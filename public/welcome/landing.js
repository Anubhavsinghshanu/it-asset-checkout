const legacyView = ['#inventory', '#returns', '#activity'].includes(location.hash);
if (location.pathname === '/' && legacyView) {
  location.replace('/workspace/' + location.hash);
} else {
  const showcase = document.querySelector('.showcase');
  const stages = ['pickup', 'assigned', 'returned'];
  const screens = stages.map((stage) => document.getElementById('preview-' + stage));
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let pending = [];

  function showStage(index) {
    showcase.dataset.stage = stages[index];
    for (const [position, screen] of screens.entries()) {
      screen.hidden = position !== index;
    }
  }

  function play() {
    if (motion.matches) return;
    showcase.classList.add('animating');
    pending = [
      setTimeout(() => showStage(1), 1600),
      setTimeout(() => showStage(2), 3400),
      setTimeout(() => showcase.classList.remove('animating'), 4700)
    ];
  }

  if (!motion.matches) {
    const handover = document.querySelector('.handover');
    const handoverObserver = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      handoverObserver.disconnect();
      handover.classList.add('arrived');
    }, { threshold: 0.3 });
    handoverObserver.observe(handover);

    if (matchMedia('(pointer: fine)').matches) {
      showcase.addEventListener('pointermove', (event) => {
        if (motion.matches || event.pointerType !== 'mouse') return;
        const bounds = showcase.getBoundingClientRect();
        const x = (event.clientX - bounds.left) / bounds.width - 0.5;
        const y = (event.clientY - bounds.top) / bounds.height - 0.5;
        showcase.style.setProperty('--phone-x', `${22 + x * 22}px`);
        showcase.style.setProperty('--phone-y', `${y * 18}px`);
        showcase.style.setProperty('--background-x', `${-x * 16}px`);
        showcase.style.setProperty('--background-y', `${-y * 14}px`);
      });
      showcase.addEventListener('pointerleave', () => {
        for (const property of ['--phone-x', '--phone-y', '--background-x', '--background-y']) {
          showcase.style.removeProperty(property);
        }
      });
    }

    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      play();
    }, { threshold: 0.35 });
    observer.observe(showcase);
    motion.addEventListener('change', (event) => {
      if (!event.matches) return;
      observer.disconnect();
      handoverObserver.disconnect();
      pending.forEach(clearTimeout);
      showcase.classList.remove('animating');
    });
  }
}
