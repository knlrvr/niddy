// niddy's settings for the site's own suite. It starts in shadow mode: on a pull request,
// niddy works out and reports its selection, but the whole suite still runs and is audited.
// Switch to 'selective' once the audit has enough history to trust (see the README's audit notes).
import { defineConfig } from 'niddy/config';

export default defineConfig({
  mode: 'shadow',
});
