const filter = document.querySelector('#filter');
const records = [...document.querySelectorAll('details[data-status]')];

function filterRecords() {
  for (const record of records) {
    record.hidden = filter.value !== 'all' && !record.dataset.status.split(' ').includes(filter.value);
  }
}

document.querySelector('#filter-label').hidden = false;
filter.addEventListener('change', filterRecords);

function openDevice(id) {
  const record = records.find(item => item.id === id);
  if (!record) return;
  if (record.hidden) {
    filter.value = 'all';
    filterRecords();
  }
  record.open = true;
}

for (const link of document.querySelectorAll('.queue a')) {
  link.addEventListener('click', () => openDevice(link.hash.slice(1)));
}
openDevice(location.hash.slice(1));
window.addEventListener('hashchange', () => openDevice(location.hash.slice(1)));
