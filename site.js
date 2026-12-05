(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const $$ = selector => [...document.querySelectorAll(selector)];
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const compact = matchMedia('(max-width:600px), (max-height:799px)');
  const root = document.documentElement;
  const clamp = value => Math.min(1, Math.max(0, value));
  let ticking = false;

  const video = $('#hero-video');
  const videoToggle = $('#video-toggle');
  const hero = $('#top');
  let pausedByVisitor = false;

  function updateVideoControl() {
    videoToggle.hidden = !video.src || !!video.error || reduced.matches;
    videoToggle.textContent = video.paused ? '영상 재생' : '영상 일시정지';
  }

  function syncVideo() {
    if (document.hidden || reduced.matches || pausedByVisitor || video.error) {
      video.pause();
      updateVideoControl();
      return;
    }
    if (!video.src) video.src = video.dataset.src;
    video.play().catch(error => {
      if (error.name === 'NotAllowedError' && video.paused) hero.classList.add('film-fallback');
      updateVideoControl();
    });
  }

  video.addEventListener('playing', () => {
    hero.classList.remove('film-fallback');
    updateVideoControl();
  });
  video.addEventListener('pause', updateVideoControl);
  video.addEventListener('error', () => {
    hero.classList.add('film-fallback');
    updateVideoControl();
  });
  videoToggle.addEventListener('click', () => {
    pausedByVisitor = !video.paused;
    if (!pausedByVisitor) hero.classList.remove('film-fallback');
    syncVideo();
  });
  // The parser may have already received an error from the media host.
  if (video.error) hero.classList.add('film-fallback');
  document.addEventListener('visibilitychange', syncVideo);
  reduced.addEventListener('change', syncVideo);
  syncVideo();

  function renderScroll() {
    const animated = !compact.matches && !reduced.matches;
    root.classList.toggle('scenes-animated', animated);
    const approach = $('.approach');
    const progressScene = clamp(-approach.getBoundingClientRect().top / Math.max(1, approach.offsetHeight - innerHeight));
    const stage = Math.min(2, Math.floor(progressScene * 3));
    $$('.scene').forEach((el, i) => el.classList.toggle('active', i === stage));
    $$('.scene-copy').forEach((el, i) => {
      el.classList.toggle('active', i === stage);
      if (animated) el.setAttribute('aria-hidden', String(i !== stage));
      else el.removeAttribute('aria-hidden');
    });
    $$('[data-scene]').forEach((el, i) => {
      el.classList.toggle('active', i === stage);
      el.setAttribute('aria-pressed', String(i === stage));
    });
    $('#scene-counter').textContent = `0${stage + 1} / 03`;
    ticking = false;
  }
  function schedule() {
    if (!ticking) { ticking = true; requestAnimationFrame(renderScroll); }
  }
  $$('[data-scene]').forEach(button => button.addEventListener('click', () => {
    const section = $('.approach');
    const range = section.offsetHeight - innerHeight;
    scrollTo({ top: scrollY + section.getBoundingClientRect().top + range * (Number(button.dataset.scene) / 3 + .1), behavior: reduced.matches ? 'instant' : 'smooth' });
  }));
  const observer = new IntersectionObserver(entries => entries.forEach(entry => {
    if (entry.isIntersecting) entry.target.classList.add('visible');
  }), { threshold: .45 });
  $$('.statement span,.product-stage').forEach(el => observer.observe(el));
  $$('[data-contact]').forEach(button => button.addEventListener('click', () => $('#contact-dialog').showModal()));
  $('#credits-open').addEventListener('click', () => $('#credits-dialog').showModal());
  $$('[data-close]').forEach(button => button.addEventListener('click', () => button.closest('dialog').close()));
  $$('dialog').forEach(dialog => dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
  }));
  addEventListener('scroll', schedule, { passive: true });
  addEventListener('resize', schedule);
  reduced.addEventListener('change', schedule);
  compact.addEventListener('change', schedule);
  root.classList.add('enhanced');
  renderScroll();
})();
