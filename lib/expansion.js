/* The validators and the prompt builder live in public/js/expansion.js now,
 * because the browser needs the validators too: a registry that arrives in an
 * imported save, or from a hand-edited expansions file, is checked against the
 * same rules the server checks a model's reply against. This keeps the
 * server's import path where it always was. */
export * from '../public/js/expansion.js';
