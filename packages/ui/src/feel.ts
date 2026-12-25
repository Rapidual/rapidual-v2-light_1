/** A small tap you can feel, for controls that change a value. The app says how. Without that, or on the web, nothing happens. */
let feel: () => void = () => undefined;
export const setFeel = (how: () => void): void => { feel = how; };
export const felt = (): void => feel();
