const form = document.querySelector('#login');
const password = form.elements.password;
const toggle = document.querySelector('#toggle');
const submit = document.querySelector('#submit');
const feedback = document.querySelector('#feedback');

toggle.addEventListener('click', () => {
  const reveal = password.type === 'password';
  password.type = reveal ? 'text' : 'password';
  toggle.textContent = reveal ? 'Hide' : 'Show';
  toggle.setAttribute('aria-label', reveal ? 'Hide password' : 'Show password');
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  submit.disabled = true;
  submit.textContent = 'Signing in…';
  feedback.textContent = '';
  try {
    const response = await fetch(form.action, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.fromEntries(new FormData(form)))
    });
    if (response.ok) {
      location.replace('../../workspace/' + location.hash);
      return;
    }
    feedback.textContent = response.status === 401 ? 'Check your username and password.' :
      response.status === 429 ? 'Too many attempts. Please try again in a minute.' : 'Sign-in is unavailable. Please try again.';
  } catch {
    feedback.textContent = 'Could not reach the server. Check your connection and try again.';
  }
  submit.disabled = false;
  submit.textContent = 'Sign in →';
});
