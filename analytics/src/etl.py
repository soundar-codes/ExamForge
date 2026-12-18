import os
import pathlib
import duckdb

TABLES = [
    "students",
    "questions",
    "exams",
    "exam_questions",
    "attempts",
    "question_responses",
    "code_submissions",
    "proctor_events",
]

BASE_DIR = pathlib.Path(__file__).resolve().parent.parent
DB_PATH = BASE_DIR / "warehouse.duckdb"
CSV_DIR = BASE_DIR / "data"


def main():
    source = os.getenv("ANALYTICS_SOURCE", "postgres").lower()
    dsn = os.getenv(
        "ANALYTICS_PG_DSN",
        "postgresql://exam_user:exam_pass@localhost:5432/exam_platform",
    )

    con = duckdb.connect(str(DB_PATH))
    con.execute("CREATE SCHEMA IF NOT EXISTS raw;")

    if source == "postgres":
        con.execute("INSTALL postgres; LOAD postgres;")
        con.execute(f"ATTACH '{dsn}' AS pg (TYPE POSTGRES, READ_ONLY);")
        for t in TABLES:
            con.execute(f"CREATE OR REPLACE TABLE raw.{t} AS SELECT * FROM pg.analytics.{t};")
        print(f"Loaded {len(TABLES)} tables from Postgres analytics schema into {DB_PATH}")
    else:
        for t in TABLES:
            csv_file = CSV_DIR / f"{t}.csv"
            if csv_file.exists():
                con.execute(
                    f"CREATE OR REPLACE TABLE raw.{t} AS SELECT * FROM read_csv_auto('{csv_file}');"
                )
        print(f"Loaded CSV files from {CSV_DIR} into {DB_PATH}")

    con.close()


if __name__ == "__main__":
    main()
