import pkg from '../package.json';

/** Die Fassung von Strix. Im Abbild steht sie in der Umgebung (`Dockerfile`), sonst gilt package.json. */
export const STRIX_VERSION: string = /^\d/.test(process.env.STRIX_VERSION ?? '') ? process.env.STRIX_VERSION! : pkg.version;
