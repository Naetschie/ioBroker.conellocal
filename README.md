# ioBroker.conellocal

Reads Conel/SYR water softeners through their **local** HTTP API — no cloud,
no login, live values.

Newer controllers (verified on a Conel CLEAR PRO SOFT, firmware `NSD.V1.012`)
answer `GET http://<ip>:5333/neosoft/get/ALL` with the same field codes the
SYR/Conel cloud uses. This adapter polls that endpoint and maps the known
fields to readable states.

## Installation

```
iobroker url https://github.com/Naetschie/ioBroker.conellocal
```

Then create an instance and enter the device's IP address in its settings.

## Settings

| Setting | Default | Notes |
|---|---|---|
| IP / host | – | required |
| Port | 5333 | |
| API path | `neosoft` | `safe-tec` / `trio` answered identically on the tested device |
| Interval | 60 s | the device seems to answer only one request at a time, so polling is sequential |
| Timeout | 10 s | |

## States

| State | Field | Unit |
|---|---|---|
| `Rohwasserhaerte` | `getIWH` | °dH |
| `Weichwasserhaerte` | `getOWH` | °dH |
| `SalzvorratWochen` | `getSS1` | weeks |
| `SalzmengeKg` | `getSV1` | kg |
| `Durchfluss` | `getFLO` | l/h |
| `RegenerationIntervallTage` | `getRPD` | days |
| `RegenerationUhrzeit` | `getRTM` | HH:MM |
| `RegenerationLaeuft` | `getRG1` | boolean |
| `Alarm` / `Warnung` / `Hinweis` | `getALA` / `getWRN` / `getNOT` | `"FF"` = nothing active |
| `Gesamtzaehler` | `getVOL` | raw device units, not verified yet |
| `Seriennummer` / `Firmware` | `getSRN` / `getVER` | |
| `LetzteAntwort` | – | epoch ms of the last successful poll |
| `info.connection` | – | device answered the last poll |
| `raw.*` | every field | unchanged, for anything not mapped above |

`raw.*` states take the JSON type the device sends (number, boolean or
text); if the device changes a field's type, the object's type follows.
Arrays (`getCMS`, `getLMS`) are stored as JSON text, `null` is stored as
`null` without changing the type.

Field meanings were confirmed by comparing live values with the Conel Clear
app's status screen. Not available locally: the micro-leak counter `getNPS`
and the cloud's 6-hour consumption statistics.

## License

MIT
