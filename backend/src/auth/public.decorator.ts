import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'isPublic';

/**
 * Every route needs a valid session unless it carries this decorator. Default
 * deny: forgetting to protect a new route is impossible, forgetting to open
 * one is merely a visible 401.
 */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
