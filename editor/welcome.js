export const welcome = (mod) => `// Welcome to dumbdown

This is a real document. Change it, break it, or open Documents and start your own.

What you type is what gets saved: plain text that reads well with nothing to render it. The marks in the margin are the whole format.

/// Lists

- A dash starts a bullet
-- Two dashes go one deeper
- Enter carries the list on, Tab nests it

1. Numbers count themselves
  a. Tab turns a number into a letter
2. Shift-Tab brings it back

/// Making a point

Use ALL CAPS for emphasis. Put the cursor on a word and press ${mod}B.

[NOTE] A label gives a line some context.

!! Two bangs mean somebody has to do something.

>> Two arrows mark the part worth keeping.

"Quotes are just quotes,
and can run over a few lines."

/// Code and math

Put \`code\` in backticks, or fence off a block:

\`\`\`js
const crane = { yard: 'Govan', lifts: 250 };
\`\`\`

Dollar signs hold LaTeX, so $e^{i\\pi} + 1 = 0$ sets itself. Click a formula to edit it.

$$
\\int_0^\\infty e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}
$$
`;
