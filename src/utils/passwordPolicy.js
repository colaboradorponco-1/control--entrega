export const PASSWORD_MINIMO = 8;
export const MENSAJE_POLITICA_PASSWORD =
  'La contraseña debe tener al menos 8 caracteres e incluir una mayúscula, una minúscula y un número.';

export const passwordCumplePolitica = (password) =>
  typeof password === 'string' &&
  password.length >= PASSWORD_MINIMO &&
  /\p{Ll}/u.test(password) &&
  /\p{Lu}/u.test(password) &&
  /\p{N}/u.test(password);
