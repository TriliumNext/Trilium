import type { NoteSample } from "@triliumnext/plugin-sdk/ui";

/** Tunes offered under an empty note. Each one is in the public domain and shows a part of the notation. */
export const SAMPLES: NoteSample[] = [
    {
        // The default tune of the abcjs editor: repeats, a grace note and an ornament.
        name: "Cooley's",
        content: `\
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
`
    },
    {
        // Lyrics under the notes and chord symbols above them.
        name: "Twinkle, Twinkle, Little Star",
        content: `\
X: 1
T: Twinkle, Twinkle, Little Star
C: Traditional
M: 4/4
L: 1/4
K: C
"C"C C G G|"F"A A "C"G2|"F"F F "C"E E|"G7"D D "C"C2|
w: Twin-kle, twin-kle, lit-tle star, how I won-der what you are.
"C"G G "F"F F|"C"E E "G7"D2|"C"G G "F"F F|"C"E E "G7"D2|
w: Up a-bove the world so high, like a dia-mond in the sky.
"C"C C G G|"F"A A "C"G2|"F"F F "C"E E|"G7"D D "C"C2|]
w: Twin-kle, twin-kle, lit-tle star, how I won-der what you are.
`
    },
    {
        // Dotted rhythms, a tie across a bar line and dynamics.
        name: "Ode to Joy",
        content: `\
X: 1
T: Ode to Joy
C: Ludwig van Beethoven
M: 4/4
L: 1/4
Q: 1/4=120
K: D
!mf!F F G A|A G F E|D D E F|F>E E2|
F F G A|A G F E|D D E F|E>D D2|
!f!E E F D|E F/G/ F D|E F/G/ F E|D E A,F-|
F F G A|A G F E|D D E F|E>D D2|]
`
    },
    {
        // Two staves joined by a brace, with a treble and a bass clef.
        name: "Minuet in G",
        content: `\
X: 1
T: Minuet in G
C: Christian Petzold
M: 3/4
L: 1/8
%%score {RH | LH}
V: RH clef=treble
V: LH clef=bass
K: G
[V: RH] d2 GABc|d2 G2 G2|e2 cdef|g2 G2 G2|c2 dcBA|B2 cBAG|F2 GABG|A6|
[V: LH] G,4 A,2|B,6|C6|B,6|A,6|G,6|D2 B,2 G,2|D2 DC B,A,|
`
    }
];
