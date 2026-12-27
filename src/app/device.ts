/** Phones and tablets: a finger is the main way to point, so there is no keyboard or mouse to count on. */
export const onTouch = (): boolean => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches
