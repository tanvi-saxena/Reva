// Footer year
document.getElementById('year').textContent = new Date().getFullYear();

// Nav border once the page scrolls
const nav = document.querySelector('.nav');
const onScroll = () => nav.classList.toggle('scrolled', window.scrollY > 8);
window.addEventListener('scroll', onScroll, { passive: true });
onScroll();

// Signup form
// TODO: connect to a real form backend (e.g. Formspree, Tally, or your own API).
// Until then, submissions are only acknowledged in the browser and not stored.
const form = document.getElementById('signup');
const msg = document.getElementById('form-msg');
form.addEventListener('submit', (e) => {
  e.preventDefault();
  const amount = form.amount.value;
  msg.textContent = amount === '$1,000 – $10,000'
    ? "Thanks! We'll be in touch shortly to look at your bill."
    : "Thanks! We'll reach out to see how we can help.";
  form.reset();
});
