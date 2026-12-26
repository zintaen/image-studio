# Security Policy

Image Studio is a local-first application: the backend binds to `127.0.0.1` only and performs no telemetry or cloud calls. The only outbound traffic is Hugging Face model downloads you trigger and an optional, manual update check against GitHub Releases.

## Reporting a vulnerability

Please do not open a public issue for security reports. Email **zintaen@gmail.com** with:

- A description of the issue and its impact
- Steps to reproduce or a proof of concept
- The commit or version affected

You can expect an acknowledgement within a few days. If the report is accepted, a fix and credit (unless you prefer otherwise) will follow in a release.

## Scope

In scope: the Python backend (`*.py`, `setup/`), the JavaScript frontend, the Swift shell (`macos/`, `editor_vision.swift`), and the installer scripts. Out of scope: vulnerabilities in ComfyUI or third-party model weights themselves (report those upstream), and issues requiring physical access to the machine.
