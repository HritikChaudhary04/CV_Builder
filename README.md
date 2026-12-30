# CV Builder

Make an academic or professional CV in your browser. The PDF is made by real LaTeX (pdfTeX),
which runs inside the page. There is no server and no account, and CVs are stored only in the visitor's browser.

## Host it

It is a plain static site. Put these files on any static host, such as GitHub Pages.
Keep the folder structure as it is. It must be opened through a web address, not by double-clicking `index.html`.

## Change it

| File | What it holds |
| --- | --- |
| `templates.json` | The LaTeX for each template, section names, colours, default order |
| `latex.js` | Turns the form data into LaTeX |
| `app.js`, `app.css` | The page |
| `backend.js` | Saving, older versions, error messages |
| `engine.js`, `tex/` | Runs LaTeX. `texfiles.bin` holds only the packages and fonts these templates use |

Using a LaTeX package that isn't in `texfiles.bin` will give an error on the site.
See `NOTICE.md` for the licences of the included software.
