import * as assert from 'node:assert/strict';
import { frachtApi, sleep, waitFor } from '../integration/helpers';

suite('a workspace with fracht 0.5.0, which does not know workspaces', () => {
  test('says once that workspaces need fracht 0.6.0, and which version was found', async () => {
    const api = await frachtApi();
    await waitFor('the message', () => (api.snapshot().messages.length > 0 ? true : undefined));
    await sleep(1500);
    const { messages } = api.snapshot();
    assert.equal(messages.length, 1, JSON.stringify(messages));
    assert.match(
      messages[0] ?? '',
      /^This folder uses a fracht workspace, which needs fracht 0\.6\.0 or newer\. fracht 0\.5\.0 \(.*\) was found, /,
    );
  });
});
