"use strict";

/*
 * Conel/SYR water softener, read locally.
 *
 * Newer controllers (seen on a Conel CLEAR PRO SOFT with firmware
 * NSD.V1.012) answer GET http://<host>:5333/<apiPath>/get/ALL without login
 * with the same field codes the SYR/Conel cloud uses (getIWH, getSV1, ...).
 * This adapter polls that endpoint and maps the known fields to readable
 * states; every field is additionally mirrored unchanged under raw.*.
 *
 * Not available locally (cloud-only): the micro-leak counter getNPS and the
 * 6h consumption statistics.
 */

const utils = require("@iobroker/adapter-core");

// Field code -> readable state. Meanings were confirmed by comparing live
// values with the Conel Clear app's status screen; units as the app shows
// them (getFLO is l/h: real draws read 225–1156, impossible as l/min).
const FIELDS = {
    getIWH: { id: "Rohwasserhaerte", name: "Rohwasserhärte", type: "number", unit: "°dH", role: "value" },
    getOWH: { id: "Weichwasserhaerte", name: "Weichwasserhärte", type: "number", unit: "°dH", role: "value" },
    getSS1: { id: "SalzvorratWochen", name: "Salzvorrat", type: "number", unit: "Wochen", role: "value" },
    getSV1: { id: "SalzmengeKg", name: "Salzmenge", type: "number", unit: "kg", role: "value" },
    getFLO: { id: "Durchfluss", name: "Durchfluss", type: "number", unit: "l/h", role: "value.flow" },
    getRPD: { id: "RegenerationIntervallTage", name: "Regenerationsintervall", type: "number", unit: "Tage", role: "value" },
    getRTM: { id: "RegenerationUhrzeit", name: "Regenerationsuhrzeit", type: "string", role: "text" },
    getRG1: { id: "RegenerationLaeuft", name: "Regeneration läuft", type: "boolean", role: "indicator.working" },
    getALA: { id: "Alarm", name: 'Alarmcode ("FF" = kein Alarm)', type: "string", role: "text" },
    getWRN: { id: "Warnung", name: 'Warncode ("FF" = keine Warnung)', type: "string", role: "text" },
    getNOT: { id: "Hinweis", name: 'Hinweiscode ("FF" = kein Hinweis)', type: "string", role: "text" },
    getVOL: { id: "Gesamtzaehler", name: "Gesamtzähler (Rohwert)", type: "number", role: "value" },
    getSRN: { id: "Seriennummer", name: "Seriennummer", type: "string", role: "info.serial" },
    getVER: { id: "Firmware", name: "Firmware", type: "string", role: "info.firmware" },
};

function convert(value, type) {
    if (type === "number") {
        const n = Number(value);
        return Number.isFinite(n) ? n : null;
    }
    if (type === "boolean") return Number(value) === 1 || value === true || value === "true";
    return typeof value === "string" ? value : JSON.stringify(value);
}

class Conellocal extends utils.Adapter {
    constructor(options = {}) {
        super({ ...options, name: "conellocal" });
        this.pollTimer = null;
        this.knownRaw = new Map(); // raw state id -> common.type in use
        this.failureLogged = false;
        this.on("ready", this.onReady.bind(this));
        this.on("unload", this.onUnload.bind(this));
    }

    async onReady() {
        await this.setStateAsync("info.connection", false, true);

        const host = (this.config.host || "").trim();
        if (!host) {
            this.log.error("Keine IP-Adresse konfiguriert — bitte in den Instanz-Einstellungen eintragen");
            return;
        }
        const port = Number(this.config.port) || 5333;
        const apiPath = (this.config.apiPath || "neosoft").replace(/^\/+|\/+$/g, "");
        this.url = `http://${host}:${port}/${apiPath}/get/ALL`;
        this.intervalMs = Math.max(10, Number(this.config.interval) || 60) * 1000;
        this.timeoutMs = Math.max(2, Number(this.config.timeout) || 10) * 1000;

        for (const field of Object.values(FIELDS)) {
            await this.setObjectNotExistsAsync(field.id, {
                type: "state",
                common: {
                    name: field.name,
                    type: field.type,
                    role: field.role,
                    unit: field.unit,
                    read: true,
                    write: false,
                },
                native: {},
            });
        }
        await this.setObjectNotExistsAsync("LetzteAntwort", {
            type: "state",
            common: { name: "Letzte erfolgreiche Abfrage", type: "number", role: "value.time", read: true, write: false },
            native: {},
        });

        this.log.info(`Frage ${this.url} alle ${this.intervalMs / 1000} s ab`);
        await this.poll();
    }

    // Sequential, not setInterval: the device seems to answer only one
    // request at a time, so a new poll never starts before the last ended.
    async poll() {
        try {
            const res = await fetch(this.url, { signal: AbortSignal.timeout(this.timeoutMs) });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const data = await res.json();
            await this.writeData(data);
            await this.setStateAsync("LetzteAntwort", Date.now(), true);
            await this.setStateChangedAsync("info.connection", true, true);
            if (this.failureLogged) this.log.info("Anlage antwortet wieder");
            this.failureLogged = false;
        } catch (err) {
            // Log the first failure only, not every poll while it lasts.
            if (!this.failureLogged) {
                this.log.warn(`Anlage antwortet nicht (${this.url}): ${err.message}`);
                this.failureLogged = true;
            }
            await this.setStateChangedAsync("info.connection", false, true);
        }
        this.pollTimer = this.setTimeout(() => this.poll(), this.intervalMs);
    }

    async writeData(data) {
        for (const [code, field] of Object.entries(FIELDS)) {
            if (!(code in data)) continue;
            const value = convert(data[code], field.type);
            if (value !== null) await this.setStateAsync(field.id, value, true);
        }
        for (const [code, rawValue] of Object.entries(data)) {
            const id = `raw.${code.replace(this.FORBIDDEN_CHARS, "_")}`;
            // null carries no type: keep the object as it is and store null
            // (valid for every type), so a field that is sometimes null does
            // not flip its object type on every poll.
            if (rawValue === null) {
                if (this.knownRaw.has(id)) await this.setStateAsync(id, null, true);
                continue;
            }
            const type = typeof rawValue === "number" ? "number" : typeof rawValue === "boolean" ? "boolean" : "string";
            // getBUZ/getIDS were once created with a different type than the
            // device sends now, so the object follows the type of the value
            // instead of keeping the type it was first created with.
            if (this.knownRaw.get(id) !== type) {
                const obj = await this.getObjectAsync(id);
                if (!obj) {
                    await this.setObjectAsync(id, {
                        type: "state",
                        common: { name: code, type, role: "state", read: true, write: false },
                        native: {},
                    });
                } else if (obj.common.type !== type) {
                    await this.extendObjectAsync(id, { common: { type } });
                }
                this.knownRaw.set(id, type);
            }
            await this.setStateAsync(id, type === "string" ? convert(rawValue, "string") : rawValue, true);
        }
    }

    onUnload(callback) {
        try {
            if (this.pollTimer) this.clearTimeout(this.pollTimer);
            callback();
        } catch {
            callback();
        }
    }
}

if (require.main !== module) {
    module.exports = (options) => new Conellocal(options);
} else {
    new Conellocal();
}
