// Bluetooth devices: FTMS smart trainer, heart-rate strap, and a demo trainer.
//
// FTMS (Fitness Machine Service, 0x1826) is the open Bluetooth profile used by
// Zwift, Rouvy & co. to control smart trainers.

const FTMS_SERVICE = 0x1826;
const INDOOR_BIKE_DATA = 0x2ad2;
const CONTROL_POINT = 0x2ad9;
const POWER_RANGE = 0x2ad8;

const OP = {
  REQUEST_CONTROL: 0x00,
  START_RESUME: 0x07,
  SET_TARGET_POWER: 0x05,
  SET_SIMULATION: 0x11,
  RESPONSE: 0x80,
};
const RESULT = { SUCCESS: 0x01, NOT_SUPPORTED: 0x02, INVALID_PARAM: 0x03, FAILED: 0x04, NOT_PERMITTED: 0x05 };

// Services we ask permission for, so we can report what a device offers when FTMS is missing.
// (Web Bluetooth only reveals services that were requested up front.)
const ZWIFT_SERVICE = '00000001-19ca-4651-86e5-fa29dcdd09d1';
const KNOWN_SERVICES = [
  [FTMS_SERVICE, 'FTMS trainer control'],
  [0x1818, 'Cycling Power'],
  [0x1816, 'Speed & Cadence'],
  [0x180d, 'Heart Rate'],
  [0x180a, 'Device Information'],
  [0x180f, 'Battery'],
  ['6e40fec1-b5a3-f393-e0a9-e50e24dcca9e', 'Tacx FE-C'],
  [ZWIFT_SERVICE, 'Zwift Click/Play/Ride'],
];
const fullUuid = (u) => (typeof u === 'number' ? `0000${u.toString(16).padStart(4, '0')}-0000-1000-8000-00805f9b34fb` : u.toLowerCase());
const serviceName = (uuid) => KNOWN_SERVICES.find(([u]) => fullUuid(u) === uuid.toLowerCase())?.[1] || uuid;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function bluetoothAvailable() {
  return typeof navigator !== 'undefined' && !!navigator.bluetooth;
}

export class FtmsTrainer extends EventTarget {
  name = 'Trainer';
  powerRange = null;
  #cp = null;
  #pending = null; // write waiting for its control-point indication
  #next = null; // latest command not yet sent (older ones are dropped)
  #busy = false;

  /**
   * @param {{ all?: boolean }} opts  all: list every nearby Bluetooth device instead of only
   *   those advertising FTMS (for trainers that don't put FTMS in their advertisement).
   */
  async connect({ all = false } = {}) {
    if (!bluetoothAvailable()) throw new Error('Web Bluetooth is not available in this browser.');
    const optionalServices = KNOWN_SERVICES.map(([u]) => u);
    this.device = await navigator.bluetooth.requestDevice(all
      ? { acceptAllDevices: true, optionalServices }
      : { filters: [{ services: [FTMS_SERVICE] }], optionalServices });
    this.name = this.device.name || 'Trainer';

    // Android often drops a fresh BLE link within a second or two (GATT error 133 and
    // friends); connecting again usually works. So the whole setup is retried.
    const attempts = [];
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        await this.#setup();
        this.#ready = true;
        return;
      } catch (e) {
        if (e.name === 'NoFtmsError') throw e; // a real answer, not a flaky link
        attempts.push(`${e.name}: ${e.message}`);
        console.warn(`Trainer setup attempt ${attempt} failed`, e);
        this.disconnect();
        if (attempt < 3) await sleep(1000 * attempt);
      }
    }
    const err = new Error(
      `"${this.name}" was found, but the connection dropped during setup on all 3 attempts.\nLast error: ${attempts.at(-1)}`,
    );
    err.name = 'NetworkError';
    err.attempts = attempts;
    throw err;
  }

  #ready = false;
  // Bound once, so retries don't stack duplicate listeners on the same characteristics.
  #onCpEvent = (e) => this.#onControlPoint(e.target.value);
  #onDataEvent = (e) => this.#onBikeData(e.target.value);
  #onGattDown = () => { if (this.#ready) this.dispatchEvent(new Event('disconnected')); };

  async #setup() {
    this.device.removeEventListener('gattserverdisconnected', this.#onGattDown);
    this.device.addEventListener('gattserverdisconnected', this.#onGattDown);
    const server = await this.device.gatt.connect();
    // Give Android a moment to finish service discovery before using the link.
    await sleep(600);
    if (!this.device.gatt.connected) {
      throw Object.assign(new Error('Disconnected right after connecting'), { name: 'NetworkError' });
    }
    const svc = await this.#findFtms(server);

    this.#cp = await svc.getCharacteristic(CONTROL_POINT);
    this.#cp.addEventListener('characteristicvaluechanged', this.#onCpEvent);
    await this.#cp.startNotifications();

    const data = await svc.getCharacteristic(INDOOR_BIKE_DATA);
    data.addEventListener('characteristicvaluechanged', this.#onDataEvent);
    await data.startNotifications();

    try {
      const v = await (await svc.getCharacteristic(POWER_RANGE)).readValue();
      this.powerRange = { min: v.getInt16(0, true), max: v.getInt16(2, true) };
    } catch { /* optional characteristic */ }

    await this.#requestControl();
    if (!this.device.gatt.connected) {
      throw Object.assign(new Error('Disconnected while taking control of the trainer'), { name: 'NetworkError' });
    }
  }

  disconnect() {
    if (this.device?.gatt?.connected) this.device.gatt.disconnect();
  }

  // Android sometimes finishes service discovery a moment after connecting, so retry a
  // few times. If FTMS really is missing, report which services the device does offer.
  // Any other error (e.g. the link dropped) is passed up so the whole setup is retried.
  async #findFtms(server) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await server.getPrimaryService(FTMS_SERVICE);
      } catch (e) {
        if (e.name !== 'NotFoundError') throw e;
        if (attempt < 2) await sleep(1200);
      }
    }
    let services = [];
    try {
      services = (await server.getPrimaryServices()).map((s) => serviceName(s.uuid));
    } catch { /* none of the requested services */ }
    console.warn(`"${this.name}" services:`, services);
    this.disconnect();

    const err = new Error();
    err.name = 'NoFtmsError';
    err.services = services;
    const list = services.length ? services.join(', ') : 'none that this app knows';
    if (services.includes('Zwift Click/Play/Ride')) {
      err.message = `"${this.name}" looks like the Zwift Click/Cog controller, not the trainer itself. Pick the other entry in the list.`;
    } else if (!services.length) {
      err.message = `"${this.name}" reported no trainer services. Android may be using an outdated Bluetooth cache: switch Bluetooth off and on (and switch the trainer off and on), then try again.`;
    } else {
      err.message = `"${this.name}" offers no trainer control (FTMS). It reported: ${list}. Is this the trainer, or a sensor/controller?`;
    }
    throw err;
  }

  /** ERG mode: hold a fixed wattage regardless of cadence. */
  setTargetPower(watts) {
    let w = Math.round(watts);
    if (this.powerRange) w = Math.min(this.powerRange.max, Math.max(this.powerRange.min, w));
    const b = new DataView(new ArrayBuffer(3));
    b.setUint8(0, OP.SET_TARGET_POWER);
    b.setInt16(1, w, true);
    this.#send(b);
  }

  /** Simulation mode: the trainer computes resistance from grade + its own speed. */
  setGrade(gradePct, crr = 0.004, cw = 0.51) {
    const b = new DataView(new ArrayBuffer(7));
    b.setUint8(0, OP.SET_SIMULATION);
    b.setInt16(1, 0, true); // wind speed, 0.001 m/s
    b.setInt16(3, Math.round(gradePct * 100), true); // grade, 0.01 %
    b.setUint8(5, Math.round(crr / 0.0001)); // rolling resistance coefficient
    b.setUint8(6, Math.round(cw / 0.01)); // wind resistance coefficient, kg/m
    this.#send(b);
  }

  async #requestControl() {
    await this.#write(new Uint8Array([OP.REQUEST_CONTROL]));
    await this.#write(new Uint8Array([OP.START_RESUME]));
  }

  #send(view) {
    this.#next = new Uint8Array(view.buffer);
    if (!this.#busy) this.#pump();
  }

  async #pump() {
    this.#busy = true;
    try {
      let retried = false;
      while (this.#next) {
        const bytes = this.#next;
        this.#next = null;
        const result = await this.#write(bytes);
        if (result === RESULT.NOT_PERMITTED && !retried) {
          retried = true;
          await this.#requestControl();
          this.#next ??= bytes;
        } else {
          retried = false;
          if (result !== RESULT.SUCCESS) console.warn('FTMS command 0x' + bytes[0].toString(16), 'result', result);
        }
      }
    } finally {
      this.#busy = false;
    }
  }

  // Control-point writes must be serialized: send, then wait for the indication.
  #write(bytes) {
    return new Promise((resolve) => {
      const timer = setTimeout(() => { this.#pending = null; resolve(-1); }, 2000);
      this.#pending = {
        op: bytes[0],
        done: (r) => { clearTimeout(timer); this.#pending = null; resolve(r); },
      };
      this.#cp.writeValueWithResponse(bytes).catch((err) => {
        console.warn('FTMS write failed', err);
        this.#pending?.done(-1);
      });
    });
  }

  #onControlPoint(dv) {
    if (dv.byteLength >= 3 && dv.getUint8(0) === OP.RESPONSE && this.#pending && dv.getUint8(1) === this.#pending.op) {
      this.#pending.done(dv.getUint8(2));
    }
  }

  #onBikeData(dv) {
    const d = parseIndoorBikeData(dv);
    this.dispatchEvent(new CustomEvent('data', { detail: d }));
  }
}

/** Parse the FTMS Indoor Bike Data characteristic (fields depend on flag bits). */
export function parseIndoorBikeData(dv) {
  const f = dv.getUint16(0, true);
  let o = 2;
  const d = {};
  const has = (n) => o + n <= dv.byteLength;
  if (!(f & 0x0001) && has(2)) { d.speed = dv.getUint16(o, true) / 100; o += 2; } // km/h
  if (f & 0x0002) o += 2; // average speed
  if ((f & 0x0004) && has(2)) { d.cadence = dv.getUint16(o, true) / 2; o += 2; }
  if (f & 0x0008) o += 2; // average cadence
  if (f & 0x0010) o += 3; // total distance
  if (f & 0x0020) o += 2; // resistance level
  if ((f & 0x0040) && has(2)) { d.power = dv.getInt16(o, true); o += 2; }
  if (f & 0x0080) o += 2; // average power
  if (f & 0x0100) o += 5; // expended energy
  if ((f & 0x0200) && has(1)) { d.hr = dv.getUint8(o); o += 1; }
  return d;
}

export class HeartRateMonitor extends EventTarget {
  name = 'HR';

  async connect() {
    if (!bluetoothAvailable()) throw new Error('Web Bluetooth is not available in this browser.');
    this.device = await navigator.bluetooth.requestDevice({ filters: [{ services: ['heart_rate'] }] });
    this.name = this.device.name || 'HR';
    this.device.addEventListener('gattserverdisconnected', () => this.dispatchEvent(new Event('disconnected')));
    const server = await this.device.gatt.connect();
    const svc = await server.getPrimaryService('heart_rate');
    const ch = await svc.getCharacteristic('heart_rate_measurement');
    ch.addEventListener('characteristicvaluechanged', (e) => {
      const dv = e.target.value;
      const hr = dv.getUint8(0) & 1 ? dv.getUint16(1, true) : dv.getUint8(1);
      this.dispatchEvent(new CustomEvent('data', { detail: { hr } }));
    });
    await ch.startNotifications();
  }

  disconnect() {
    if (this.device?.gatt?.connected) this.device.gatt.disconnect();
  }
}

/** Fake trainer for trying the app without hardware. */
export class DemoTrainer extends EventTarget {
  name = 'Demo trainer';
  #target = { kind: 'grade', value: 0 };
  #power = 120;
  #timer = null;

  async connect() {
    this.#timer = setInterval(() => this.#tick(), 500);
  }

  disconnect() {
    clearInterval(this.#timer);
    this.dispatchEvent(new Event('disconnected'));
  }

  setTargetPower(w) { this.#target = { kind: 'power', value: w }; }
  setGrade(g) { this.#target = { kind: 'grade', value: g }; }

  #tick() {
    const t = this.#target;
    const want = t.kind === 'power' ? t.value : Math.max(70, 175 + t.value * 15);
    this.#power += (want - this.#power) * 0.3 + (Math.random() - 0.5) * 10;
    const grade = t.kind === 'grade' ? t.value : 0;
    const cadence = 88 + (Math.random() - 0.5) * 6 - grade * 0.8;
    this.dispatchEvent(new CustomEvent('data', {
      detail: { power: Math.round(this.#power), cadence: Math.round(cadence), hr: Math.round(90 + this.#power * 0.28) },
    }));
  }
}
