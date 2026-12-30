# StudyQuotients — Complete Exam & NCERT Portal (Portable Package)

Self-contained offline & GitHub Pages package containing **203 interactive test suites (23,782 questions)**, **310 source PDFs**, **Other Books Interactive Reader**, and **215 Official NCERT links**.

## Option 1: Run on Another PC (After Extracting ZIP)
- **Windows (Recommended):** Double-click `START_WEBSITE.bat` (starts a local server if Python 3 is installed, or opens `index.html` directly in your browser).
- **Mac / Linux / Terminal:** Run `python3 start_website.py` inside the extracted folder (or open `index.html` directly in any browser).

## Option 2: Upload to GitHub Repository & Host with GitHub Pages
> Because the package contains ~657 MB of source PDFs (every individual file is under GitHub's 100 MB per-file limit), push the extracted `StudyQuotient_Website_All` folder contents using **Git** or **GitHub Desktop** (GitHub web drag-and-drop caps at 100 files / 25 MB per upload).

```bash
cd StudyQuotient_Website_All
git init
git add .
git commit -m "Add complete StudyQuotients interactive quiz and PDF portal"
git branch -M main
git remote add origin https://github.com/<YOUR_USERNAME>/<YOUR_REPO>.git
git push -u origin main
```

To enable live hosting via **GitHub Pages**:
1. Open your GitHub repository **Settings -> Pages**.
2. Under **Build and deployment -> Source**, choose **Deploy from a branch**.
3. Select branch `main` and folder `/ (root)`, then click **Save**.
