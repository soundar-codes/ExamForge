import pathlib
import duckdb

BASE_DIR = pathlib.Path(__file__).resolve().parent.parent
DB_PATH = BASE_DIR / "warehouse.duckdb"
OUT_HTML = BASE_DIR / "dashboard.html"


def main():
    con = duckdb.connect(str(DB_PATH), read_only=True)
    exams = con.execute(
        """
        SELECT e.title, COUNT(a.attempt_id) AS attempts,
               ROUND(AVG(a.total_score), 2) AS avg_score,
               MAX(a.total_score) AS max_score
        FROM raw.exams e
        LEFT JOIN raw.attempts a ON a.exam_id = e.exam_id
        GROUP BY e.title
        """
    ).fetchall()
    con.close()

    rows_html = "".join(
        f"<tr><td>{r[0]}</td><td>{r[1]}</td><td>{r[2] or 0}</td><td>{r[3] or 0}</td></tr>"
        for r in exams
    )
    html = f"""<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>ExamForge Analytics Warehouse</title>
<style>body{{font-family:system-ui,sans-serif;margin:32px;}}table{{border-collapse:collapse;width:100%;}}th,td{{border:1px solid #ddd;padding:8px;text-align:left;}}th{{background:#f4f4f5;}}</style>
</head><body>
<h1>ExamForge Analytics Warehouse Dashboard</h1>
<p>Generated from DuckDB warehouse ({DB_PATH.name})</p>
<table><thead><tr><th>Exam</th><th>Attempts</th><th>Avg Score</th><th>Max Score</th></tr></thead>
<tbody>{rows_html}</tbody></table>
</body></html>"""
    OUT_HTML.write_text(html, encoding="utf-8")
    print(f"Dashboard written to {OUT_HTML}")


if __name__ == "__main__":
    main()
