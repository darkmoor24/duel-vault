/** Base de los assets locales de public/ml/, relativa a la base de Vite.
 * Con `base: './'` es './ml/' y funciona igual en local y bajo cualquier
 * subpath. Nunca '/ml/' absoluto, que se rompería bajo un subpath. */
export const ML_BASE = `${import.meta.env.BASE_URL}ml/`;
