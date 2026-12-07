"""Use the official OCI CLI's temporary browser session, with a loopback callback.

Writes only the login URL and readiness metadata to the dedicated Phoenix folder.
Existing Tokyo configuration and permanent API keys are not changed.
"""
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import webbrowser
from oci_cli import cli_setup_bootstrap as bootstrap

base = Path(os.environ['LOCALAPPDATA']) / 'Agent Hub' / 'oci-phoenix'
base.mkdir(exist_ok=True)
login = base / ('login-' + datetime.now(timezone.utc).strftime('%Y%m%d-%H%M%S'))
login.mkdir()
server = bootstrap.StoppableHttpServer

def local_server(address, handler):
    return server(('127.0.0.1', address[1]), handler)

def save_url(url):
    (login / 'browser-url.txt').write_text(url, encoding='utf-8')
    (base / 'pending-login.json').write_text(json.dumps({'directory': str(login)}), encoding='utf-8')
    return True

bootstrap.StoppableHttpServer = local_server
webbrowser.open_new = save_url
session = bootstrap.create_user_session(region='us-phoenix-1')
bootstrap.persist_user_session(session, profile_name='AUTOSS_PHOENIX',
    config=str(login / 'config'), token_location=str(login / 'tokens'),
    persist_token=True, session_auth=True)
(base / 'session-config.json').write_text(json.dumps({'config': str(login / 'config'),
    'profile': 'AUTOSS_PHOENIX', 'region': session.region,
    'authenticated_at': datetime.now(timezone.utc).isoformat()}), encoding='utf-8')
print('Phoenix temporary CLI session saved. No permanent API key registered.')
