document.getElementById('help-view')!.innerHTML = '<p id="help-text">Need a hand? Call the shop.</p>';
document.getElementById('done')!.addEventListener('click', () => window.close());
document.getElementById('tide-times')!.addEventListener('click', async () => {
  const { describeTides } = await import('./help/tides');
  document.getElementById('tides')!.textContent = describeTides('12:00');
});
