// Embeds the partner widget from a second origin, served by a second preview server on port
// 4175. ?frame=same-site loads it from localhost:4175: another origin, but the same site, so
// Chrome keeps it in this page's process. ?frame=cross-site loads it from 127.0.0.1:4175, another
// site: with site isolation on, Chrome moves it to a process of its own (an out-of-process iframe).

const hosts: Record<string, string> = { 'same-site': 'http://localhost:4175', 'cross-site': 'http://127.0.0.1:4175' };
const host = hosts[new URLSearchParams(location.search).get('frame') ?? ''] ?? hosts['same-site'];

const frame = document.createElement('iframe');
frame.src = `${host}/partner.html`;
frame.title = 'Charter rates';
frame.width = '320';
frame.height = '120';
document.getElementById('partner-frame')!.append(frame);

// Removes the frame without navigating the page, so its coverage can only be read before then.
document.getElementById('hide-partners')!.addEventListener('click', () => frame.remove());

// The help page from the other site, opened without an opener: Chrome gives it a process of its
// own, so nothing it runs shows up in this page's coverage.
document.getElementById('charter-help')!.addEventListener('click', () => {
  window.open(`${hosts['cross-site']}/help.html`, 'charter-help', 'popup,noopener');
});
