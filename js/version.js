/**
 * Single place for the app and saved-data version numbers.
 *
 * When you publish an update to the app:
 * 1. Change APP_VERSION below (for example from '2.1.0' to '2.1.1').
 * 2. Also change APP_VERSION at the top of sw.js to match.
 * 3. Only increase DATA_VERSION if you change the structure of saved data
 *    and add a matching upgrade step in js/storage.js.
 */
export const APP_VERSION = '3.2.0';
export const DATA_VERSION = 11;
