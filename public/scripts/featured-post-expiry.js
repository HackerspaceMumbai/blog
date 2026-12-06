(function () {
  const spotlight = document.querySelector('[data-featured-post-spotlight]');
  if (!(spotlight instanceof HTMLElement)) return;

  const rawExpiresAt = spotlight.dataset.highlightExpiresAt;
  if (!rawExpiresAt) return;

  const expiresAtMs = Number(rawExpiresAt);
  if (!Number.isFinite(expiresAtMs)) return;

  if (Date.now() > expiresAtMs) {
    spotlight.classList.add('hidden');
    spotlight.setAttribute('aria-hidden', 'true');
  }
})();
