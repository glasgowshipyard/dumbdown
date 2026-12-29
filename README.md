+++

// Dumbdown v2

Convert Markdown to clean, human-readable dumbdown format.

/// What is Dumbdown?

Dumbdown is a text formatting system designed for humans, not machines. Unlike Markdown or HTML, dumbdown is immediately readable without any rendering - what you see in plain text is what you get.
```
Key principles:
- Human-readable first
- No rendering required
- Simple, consistent rules
- Two heading levels
-- // Heading One
-- /// Heading Two
- Plain text emphasis (ALL CAPS)
```
/// Features
```
- Full-screen editor at /write/ (see below)
- Markdown to Dumbdown converter (primary)
- HTML to Dumbdown converter (secondary)
- Clean three-layer architecture
- Preserves LaTeX math expressions
- REST API for integration
- Comprehensive test suite
```
/// The Editor

Open /write/ and type. Documents save themselves in the browser as you go.
```
- Markers hang in the margin, words line up
- LaTeX sets itself, click or arrow into a formula to edit it
- Lists carry on, nest with Tab and renumber themselves
- Preview shows the document as an ordinary typeset page
- Opens .md (converted) and .txt, exports .txt, .md and PDF
- Paste Markdown and it offers to convert it
```
Keys (Cmd on a Mac, Ctrl elsewhere):
```
Cmd B            ALL CAPS on and off
Cmd Alt 1 / 2    Title / subtitle
Cmd Shift 8 / 7  Bullets / numbers
Cmd Shift M      Math
Cmd E            Preview
Cmd Shift F      Focus on one paragraph
Cmd F            Find and replace
Cmd S / Cmd O    Save to a file / open a file
Cmd \            Documents
Esc then Tab     Leave the editor by keyboard
```
Documents live in one browser on one machine. Export what you want to keep.

The source is in editor/. It is bundled into public/write/build, which is committed so the site deploys with no build step. After changing it:
```
npm run build:editor
```

/// API Usage

Convert Markdown to Dumbdown:
```
POST /convert-markdown
Content-Type: application/json

{
  "markdown": "# Hello World\n\nThis is **bold** text."
}
```

Response:
```
{
  "success": true,
  "dumbdown": "+++\n\n// Hello World\n\nThis is BOLD text.\n\n+++"
}
```

HTML conversion is also supported via POST /convert endpoint.

/// Architecture

Dumbdown uses a three-layer pipeline:

1. Parser - Converts input (HTML or Markdown) to semantic tree
2. Normalizer - Cleans and optimizes the tree structure
3. Serializer - Outputs clean dumbdown text

The editor, preview and exports share one parser, src/dumbdown.js.

For Markdown conversion:
```
- Headings: # -> //, ## and beyond -> ///
- Bold/Italic: **text** or *text* -> TEXT
- Lists: - item -> - item (with -- for nesting, a. under numbers)
- Links: [text](url) -> text (url)
- Code: left exactly as it was
- Math: left exactly as it was
```

/// Dumbdown Format

Document markers:
```
+++
// Your content here
+++
```

Headings:
```
// Main Title
/// Subtitle
```

Lists:
```
- First item
- Second item
-- Nested item
```

Emphasis:
```
This is IMPORTANT text.
```

Code:
```
Inline: `code here`
```

Code Block:
```
Conventional backtics

code block

Conventional closure
```

Labels:
```
[NOTE] Additional context
[WARNING] Important warning
```

Callouts:
```
!! Action required
>> Key insight
```

Quotes:
```
"This is a quoted section."
```

+++
