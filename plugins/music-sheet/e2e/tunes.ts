/** The default tune of the abcjs editor: a title and four lines of music. */
export const COOLEYS = `\
X: 1
T: Cooley's
M: 4/4
L: 1/8
R: reel
K: Emin
|:D2|EB{c}BA B2 EB|~B2 AB dBAG|FDAD BDAD|FDAD dAFD|
EBBA B2 EB|B2 AB defg|afe^c dBAF|DEFD E2:|
|:gf|eB B2 efge|eB B2 gedB|A2 FA DAFA|A2 FA defg|
eB B2 eBgB|eB B2 defg|afe^c dBAF|DEFD E2:|
`;

const LINES_OF_COOLEYS = COOLEYS.split("\n").slice(6).join("\n");

/** Cooley's four times over: sixteen lines of music, which do not fit on one page. */
export const BIG_COOLEYS = COOLEYS + LINES_OF_COOLEYS.repeat(3);

/** The number of lines of music in {@link BIG_COOLEYS}. */
export const BIG_COOLEYS_LINES = 16;
