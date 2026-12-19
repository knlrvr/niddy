'use client';

import { localList } from './local-list';

/** Up to three products side by side. */
export const COMPARE_LIMIT = 3;
export const compareTray = localList('tackle-compare', COMPARE_LIMIT);
