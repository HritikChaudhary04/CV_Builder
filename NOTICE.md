# Included software

- **pdfTeX engine** (`tex/swiftlatexpdftex.wasm`, `tex/tex-worker.js`): from SwiftLaTeX, release v20022022.
  Source: https://github.com/SwiftLaTeX/SwiftLaTeX (EPL-2.0 or GPL-2.0 with Classpath exception). pdfTeX itself is GPL.
  `tex-worker.js` was changed for CV Builder: it reads files from a local bundle instead of a remote server,
  and returns the PDF and log together.
- **LaTeX packages and fonts** (`tex/texfiles.bin`): an unmodified selection from TeX Live 2023, mostly under the
  LaTeX Project Public License and the GUST Font License; the URW fonts are under the GPL with a font exception.
  Source: https://www.tug.org/texlive/
- **PDF.js** (`vendor/`): Apache License 2.0, Mozilla.
- **Latin Modern** (`fonts/`): GUST Font License.
