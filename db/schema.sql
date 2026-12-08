CREATE TABLE IF NOT EXISTS employees (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL UNIQUE,
  team text NOT NULL
);

CREATE TABLE IF NOT EXISTS assets (
  tag text PRIMARY KEY CHECK (tag ~ '^IT-[0-9]{4}$'),
  model text NOT NULL,
  category text NOT NULL,
  location text NOT NULL
);

CREATE TABLE IF NOT EXISTS assignments (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  asset_tag text NOT NULL REFERENCES assets(tag),
  employee_id integer NOT NULL REFERENCES employees(id),
  assigned_at timestamptz NOT NULL DEFAULT now(),
  returned_at timestamptz CHECK (returned_at >= assigned_at)
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'assignments' AND column_name = 'due_on'
  ) THEN
    ALTER TABLE assignments ADD COLUMN due_on date;
    WITH demo_dates (tag, employee, days_from_today) AS (
      VALUES ('IT-1002', 'Aarav Mehta', -1), ('IT-1003', 'Kavya Sharma', 2), ('IT-1008', 'Zoya Khan', 8)
    )
    UPDATE assignments a SET due_on = CURRENT_DATE + d.days_from_today
    FROM demo_dates d, employees e
    WHERE a.asset_tag = d.tag AND a.employee_id = e.id AND e.name = d.employee
      AND a.id = (SELECT min(prior.id) FROM assignments prior WHERE prior.asset_tag = d.tag);
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS one_active_assignment_per_asset
  ON assignments (asset_tag) WHERE returned_at IS NULL;

CREATE TABLE IF NOT EXISTS audit_events (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  assignment_id integer NOT NULL REFERENCES assignments(id),
  action text NOT NULL CHECK (action IN ('assigned', 'returned')),
  actor text NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (assignment_id, action)
);

INSERT INTO employees (name, team) VALUES
  ('Aarav Mehta', 'Engineering'),
  ('Isha Kapoor', 'People Operations'),
  ('Kavya Sharma', 'Design'),
  ('Neha Verma', 'Service Desk'),
  ('Rohan Desai', 'Finance'),
  ('Zoya Khan', 'Operations')
ON CONFLICT (name) DO NOTHING;

INSERT INTO assets (tag, model, category, location) VALUES
  ('IT-1001', 'Dell Latitude 5440', 'Laptop', 'IT stockroom'),
  ('IT-1002', 'Lenovo ThinkPad T14', 'Laptop', 'IT stockroom'),
  ('IT-1003', 'MacBook Air M3', 'Laptop', 'IT stockroom'),
  ('IT-1004', 'HP EliteBook 840', 'Laptop', 'IT stockroom'),
  ('IT-1005', 'Dell UltraSharp U2723QE', 'Monitor', 'IT stockroom'),
  ('IT-1006', 'Logitech Brio 4K', 'Webcam', 'IT stockroom'),
  ('IT-1007', 'CalDigit TS4', 'Dock', 'IT stockroom'),
  ('IT-1008', 'Dell Latitude 5450', 'Laptop', 'IT stockroom'),
  ('IT-1009', 'Lenovo ThinkVision P27h', 'Monitor', 'IT stockroom')
ON CONFLICT (tag) DO NOTHING;

-- Seed sample history once. Returned assignments remain in the table.
WITH demo_loans (tag, employee, hours_ago, return_hours_ago, due_offset) AS (
  VALUES ('IT-1002', 'Aarav Mehta', 30, NULL::integer, -1),
         ('IT-1003', 'Kavya Sharma', 8, NULL, 2),
         ('IT-1006', 'Neha Verma', 18, 3, 3),
         ('IT-1008', 'Zoya Khan', 6, NULL, 8)
), created AS (
  INSERT INTO assignments (asset_tag, employee_id, assigned_at, returned_at, due_on)
  SELECT d.tag, e.id, now() - d.hours_ago * interval '1 hour',
         now() - d.return_hours_ago * interval '1 hour', CURRENT_DATE + d.due_offset
  FROM demo_loans d JOIN employees e ON e.name = d.employee
  WHERE NOT EXISTS (SELECT 1 FROM assignments a WHERE a.asset_tag = d.tag)
  RETURNING id, assigned_at, returned_at
)
INSERT INTO audit_events (assignment_id, action, actor, occurred_at)
SELECT id, 'assigned', 'Demo technician', assigned_at FROM created
UNION ALL
SELECT id, 'returned', 'Demo technician', returned_at FROM created WHERE returned_at IS NOT NULL;
