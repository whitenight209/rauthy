"""Stage a clean, path-specific build without editing the source checkout."""
import argparse
from pathlib import Path
import re
import shutil
import subprocess

ROOT = Path(__file__).resolve().parents[1]


def validate(prefix):
    if len(prefix) > 128 or not re.fullmatch(r"(/[A-Za-z0-9_-]+)*", prefix):
        raise ValueError("expected an empty prefix or /segment[/segment...]")
    return prefix


def render(path, text, prefix):
    if not prefix:
        return text
    # These are compile-time literals in Actix attributes, session allow-lists,
    # Svelte templates, client code and the SvelteKit prerenderer.
    # Absolute URLs belonging to other providers (including issuer fixtures)
    # are independent of our mount. Keep their encoded counterparts intact.
    text = re.sub(r"https?://[A-Za-z0-9.-]+(?::[0-9]+)?/auth/v1|/auth/v1",
                  lambda m: m[0] if m[0].startswith("http") and not
                  m[0].startswith(("http://localhost:", "https://localhost:"))
                  else m[0].replace("/auth/v1", prefix + "/auth/v1"), text)
    if path.startswith("frontend/"):
        escaped = prefix.replace("/", r"\/")
        text = text.replace(r"\/auth\/v1", escaped + r"\/auth\/v1")
    if path == "src/common/src/constants.rs":
        text = text.replace('"/auth"', f'"{prefix}/auth"')
    # WebID lives outside /v1. Do not rewrite /users/.../webauthn/auth/start.
    if path in {"src/data/src/entity/webids.rs", "src/api/src/users.rs",
                "frontend/src/utils/helpers.ts"}:
        text = re.sub(r"/auth/(?=\$?\{(?:user_id|userId|id)\}/profile)", prefix + "/auth/", text)
    return text


def stage(out, prefix):
    validate(prefix)
    files = subprocess.check_output(
        ["git", "ls-files", "-z"], cwd=ROOT).decode().split("\0")
    out.mkdir(parents=True, exist_ok=False)
    for name in filter(None, files):
        # Never embed the upstream prebuilt UI in a prefixed build.
        if name.startswith(("assets/static_html/", ".git/", "docs/")):
            continue
        src = ROOT / name
        dest = out / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        if src.is_symlink():
            dest.symlink_to(src.readlink())
        elif (name.startswith("src/") and name.endswith(".rs")) or (
            name.startswith("frontend/") and src.suffix in
            {".js", ".ts", ".svelte", ".html", ".mjs"}
        ):
            dest.write_text(render(name, src.read_text(), prefix))
        else:
            shutil.copy2(src, dest)
    for name, marker in [
        ("src/common/src/constants.rs", f'AUTH_PATH: &str = "{prefix}/auth"'),
        ("src/common/src/constants.rs", f'API_PATH: &str = "{prefix}/auth/v1"'),
        ("frontend/vite.config.js", f"const apiPath = '{prefix}/auth/v1'"),
    ]:
        if marker not in (out / name).read_text():
            raise RuntimeError(f"upstream mount changed in {name}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path)
    parser.add_argument("--prefix", default="")
    args = parser.parse_args()
    stage(args.destination, args.prefix)
