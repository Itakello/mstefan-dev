"""Build a read-only input for an offline PR container from published Payload rows."""
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import stat

DATA = Path("/var/lib/docker/volumes/openship-mstefan-payload-data/_data")


def publication(db):
    db.row_factory = sqlite3.Row
    tables = {}

    def select(table, fields, where="1"):
        columns = ", ".join(fields.split())
        tables[table] = [dict(row) for row in db.execute(f"SELECT {columns} FROM {table} WHERE {where}")]

    published = "_status = 'published'"
    select("home", "id _status", published)
    select("about", "id _status photo_id", published)
    select("career", "id _status", published)
    for slug, fields in {
        "home": "eyebrow title introduction projects_action contact_action selected_work selected_work_description all_projects toolkit toolkit_description",
        "about": "title first_paragraph second_paragraph image_alt",
        "career": "mainline_color lane_spacing",
    }.items():
        if len(tables[slug]) != 1:
            raise ValueError(f"Missing published {slug}")
        select(slug + "_locales", "id _parent_id _locale " + fields, f"_parent_id IN (SELECT id FROM {slug} WHERE {published})")
        if sorted(row["_locale"] for row in tables[slug + "_locales"]) != ["en", "it"]:
            raise ValueError(f"Incomplete {slug} translations")

    select("career_jobs", "_order _parent_id _locale id branch_name company role summary start_date end_date color parent_branch_name ongoing position_title place",
           f"_parent_id IN (SELECT id FROM career WHERE {published}) AND _locale IN ('en','it')")
    select("career_assets", "_order _parent_id id branch_name photo_id",
           f"_parent_id IN (SELECT id FROM career WHERE {published}) AND EXISTS (SELECT 1 FROM career_jobs j WHERE j._parent_id=career_assets._parent_id AND j.branch_name=career_assets.branch_name AND j._locale IN ('en','it'))")
    assets = {row["id"]: row for row in tables["career_assets"]}
    select("career_assets_documents", "_order _parent_id id file_id")
    docs = [row for row in tables["career_assets_documents"] if row["_parent_id"] in assets and row["file_id"] is not None]
    tables["career_assets_documents"] = docs
    titles = {row["id"] for row in docs}
    select("career_assets_documents_locales", "id _parent_id _locale title", "_locale IN ('en','it')")
    tables["career_assets_documents_locales"] = [row for row in tables["career_assets_documents_locales"] if row["_parent_id"] in titles]
    visible = {job["branch_name"] for job in tables["career_jobs"] if (job["summary"] or "").strip()}
    visible.update(assets[row["_parent_id"]]["branch_name"] for row in docs)
    photos = {tables["about"][0]["photo_id"]}
    for asset in assets.values():
        if asset["branch_name"] not in visible:
            asset["photo_id"] = None
        photos.add(asset["photo_id"])

    select("technologies", "id name slug category icon_key proficiency _status", published)
    if not tables["technologies"]:
        raise ValueError("Empty published Stack")
    select("projects", "id title slug type year url website_url publication_url paper_url slides_url slides_preview_url _status experience_branch timeline_date", published)
    parent = f"_parent_id IN (SELECT id FROM projects WHERE {published})"
    select("projects_locales", "id _parent_id _locale summary short_summary publication article_url", parent + " AND _locale IN ('en','it')")
    select("projects_preview_urls", "_order _parent_id id url", parent)
    select("projects_preview_images", "_order _parent_id id url", parent)
    select("projects_preview_images_locales", "id _parent_id _locale label",
           f"_parent_id IN (SELECT id FROM projects_preview_images WHERE {parent}) AND _locale IN ('en','it')")
    select("projects_technologies", "_order _parent_id id technology_id importance", parent)
    filenames = {match[1] for row in tables["projects_preview_images"]
                 if (match := re.fullmatch(r"/api/media/file/([a-z0-9-]+\.(?:png|webp|jpe?g|gif))", row["url"] or "", re.I))}
    for table, ids in (("media", photos - {None}), ("documents", {row["file_id"] for row in docs})):
        select(table, "id url filename mime_type filesize width height")
        names = filenames if table == "media" else set()
        rows = [row for row in tables[table] if row["id"] in ids or row["filename"] in names]
        if ids - {row["id"] for row in rows} or names - {row["filename"] for row in rows}:
            raise ValueError("Missing published upload")
        tables[table] = rows
    media = {row["id"] for row in tables["media"]}
    select("media_locales", "id _parent_id _locale alt", "_locale IN ('en','it')")
    tables["media_locales"] = [row for row in tables["media_locales"] if row["_parent_id"] in media]
    return tables


def export(destination, data=DATA):
    db = sqlite3.connect((data / ".payload-local.db").as_uri() + "?mode=ro", uri=True)
    try:
        db.execute("BEGIN")
        tables = publication(db)
    finally:
        db.close()
    budget = 64 * 1024 * 1024
    for table in ("media", "documents"):
        folder = ".payload-" + table
        target = destination / folder
        target.mkdir()
        target.chmod(0o755)
        directory = os.open(data / folder, os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            for row in tables[table]:
                name = row["filename"]
                if not name or Path(name).name != name or name in (".", ".."):
                    raise ValueError("Invalid upload name")
                with os.fdopen(os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory), "rb") as source:
                    info = os.fstat(source.fileno())
                    budget -= info.st_size
                    if not stat.S_ISREG(info.st_mode) or info.st_size != row["filesize"] or budget < 0:
                        raise ValueError("Invalid or oversized public upload")
                    with (target / name).open("xb") as output:
                        shutil.copyfileobj(source, output)
                    (target / name).chmod(0o444)
        finally:
            os.close(directory)
    snapshot = destination / "publication.json"
    snapshot.write_text(json.dumps(tables))
    snapshot.chmod(0o444)
    destination.chmod(0o755)
