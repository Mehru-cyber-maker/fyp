"""Attack-category to MITRE ATT&CK for ICS technique labels.

The mapping is assigned by this project's author, not an official one: ATT&CK for ICS has no technique for
GNSS spoofing or MAVLink replay, so each row is the closest match. Verify the IDs against
https://attack.mitre.org/techniques/ics/ before citing them in a report.
"""
MITRE = {
    "gps": {"id": "T0856", "name": "Spoof Reporting Message"},
    "cmd": {"id": "T0855", "name": "Unauthorized Command Message"},
    "replay": {"id": "T0855", "name": "Unauthorized Command Message"},
    "jam": {"id": "T0814", "name": "Denial of Service"},
    "flood": {"id": "T0814", "name": "Denial of Service"},
    "param": {"id": "T0836", "name": "Modify Parameter"},
    "rogue": {"id": "T0848", "name": "Rogue Master"},
}
CATEGORY_NAMES = {
    "gps": "GPS spoofing", "cmd": "Command injection", "replay": "Replay attack", "jam": "Link jamming",
    "flood": "Telemetry flood (DoS)", "param": "Parameter tampering", "rogue": "Rogue drone", "anomaly": "Statistical anomaly",
    "device": "New network device",
}


def technique(category: str) -> str | None:
    t = MITRE.get(category)
    return f"{t['id']} {t['name']}" if t else None
