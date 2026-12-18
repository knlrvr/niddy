import { halfDayRate } from './partner/rates';

// Called twice, so the minifier keeps halfDayRate a function and the lab can see it run.
document.getElementById('rates')!.innerHTML = [
  `<strong id="half-day">Half-day charter: ${halfDayRate(4)}</strong>`,
  `<p id="half-day-pair">Two anglers: ${halfDayRate(2)}</p>`,
].join('');
