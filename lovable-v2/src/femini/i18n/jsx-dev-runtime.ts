/** jsx-runtime.ts for the development server and the tests */
import * as D from 'react/jsx-dev-runtime';
import { make } from './jsx-runtime';

export const Fragment = D.Fragment;
export type { JSX } from 'react';
export const jsxDEV = make((D as unknown as { jsxDEV: never }).jsxDEV);
