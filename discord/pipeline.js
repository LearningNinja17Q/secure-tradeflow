// discord/pipeline.js
// The source-independent core: raw messages -> parse -> classify -> store.
// Whatever the front door is (browser capture, human paste, an owner-provided
// webhook, or a Follow-mirror), it hands raw messages here and the downstream
// behaviour is identical.

import { parseMessage } from '../utils/parse.js';
import { classify } from '../utils/classify.js';
import { append } from '../utils/store.js';

/**
 * @param {Array<{id?,text,author?,url?,capturedAt?}>} rawMessages
 * @param {{storePath?:string}} [opts]
 * @returns {{records:object[], result:{added:number,skipped:number,total:number}}}
 */
export function ingest(rawMessages, opts = {}) {
  const records = rawMessages
    .filter((m) => m && m.text && m.text.trim())
    .map((m) => classify(parseMessage(m)));
  const result = append(records, opts.storePath);
  return { records, result };
}
