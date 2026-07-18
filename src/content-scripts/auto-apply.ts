// this content script runs in the ISOLATED world at document_start (top frame only)
// and applies any site rule matching the current page (see util/rules.ts)

import { debugLog } from '../util/log';
import { runAutoApply } from './auto-apply/run';

runAutoApply().catch((error) => debugLog('Time Travel: auto-apply failed:', error));
