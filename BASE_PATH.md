# Custom mount path

Build the frontend and server together. The prefix is a build setting because SvelteKit
prerenders the pages and Actix registers static routes. Use a fresh destination for each
build. Start with the upstream Rust, wasm-pack, Node, npm and just prerequisites, plus
Python 3.10 or newer and Git.

```sh
python3 -B -m unittest discover -s tools
just build-mounted /rauthy out/mounted
```

The server binary is at `out/mounted/target/release/rauthy`. The default empty prefix
keeps upstream paths. Nested segments such as `/tools/id` are allowed. The build stages
tracked files from the working tree, generates the mount-specific paths, prepares
translations, FIDO metadata and WASM, then embeds the newly built UI. Do not extract the
upstream UI archives into this tree. Review new route literals when merging upstream.

Keep `server.pub_url` and WebAuthn RP settings host-based. Forward the complete URI
to Rauthy. For example, inside the existing HTTPS site in Caddy:

```caddyfile
@admin path /rauthy /rauthy/
redir @admin /rauthy/auth/v1/admin 302
handle /rauthy/auth/* {
    reverse_proxy rauthy:8080
}
```

Use the exact discovery issuer, including its final slash, e.g.
`https://id.example.org/rauthy/auth/v1/`. Changing the prefix changes the issuer.
Update relying parties and external provider callbacks and sign in again. Protocols
that use origin-level well-known URLs may need separate proxy rules. Sharing an origin
with other apps also shares browser trust and host-wide cookies.

## Tests

In the staged tree, install Playwright Chromium, then run `npm test` in frontend.
For a real login, start the built server with LOCAL_TEST=true on an isolated machine
with a fresh database and no public port. Run `node tests/mounted-login.mjs` from frontend
with its disposable admin password on stdin. This checks discovery, the authorization
redirect, callback, token request, and the admin page. It rejects off-mount requests.
