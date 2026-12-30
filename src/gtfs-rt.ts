/** Reads the few GTFS-Realtime (protobuf) fields the app uses. */

const text = new TextDecoder();

class Reader {
  private view: DataView;
  pos = 0;
  constructor(private bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  get more() {
    return this.pos < this.bytes.length;
  }
  varint(): number {
    let value = 0;
    let scale = 1;
    for (;;) {
      if (this.pos >= this.bytes.length) throw new Error("Truncated protobuf");
      const b = this.bytes[this.pos++];
      value += (b & 0x7f) * scale;
      if (b < 0x80) return value;
      scale *= 128;
    }
  }
  chunk(): Uint8Array {
    const length = this.varint();
    const end = this.pos + length;
    if (end > this.bytes.length) throw new Error("Truncated protobuf");
    const out = this.bytes.subarray(this.pos, end);
    this.pos = end;
    return out;
  }
  float(): number {
    const v = this.view.getFloat32(this.pos, true);
    this.pos += 4;
    return v;
  }
  skip(wire: number) {
    if (wire === 0) this.varint();
    else if (wire === 1) this.pos += 8;
    else if (wire === 2) this.chunk();
    else if (wire === 5) this.pos += 4;
    else throw new Error(`Unsupported wire type ${wire}`);
  }
}

type Field = { int: () => number; bytes: () => Uint8Array; str: () => string; float: () => number };

/** Calls `on` for each field. A field it doesn't read is skipped. */
function each(bytes: Uint8Array, on: (field: number, value: Field) => void) {
  const r = new Reader(bytes);
  while (r.more) {
    const tag = r.varint();
    const start = r.pos;
    on(Math.floor(tag / 8), {
      int: () => r.varint(),
      bytes: () => r.chunk(),
      str: () => text.decode(r.chunk()),
      float: () => r.float(),
    });
    if (r.pos === start) r.skip(tag % 8);
  }
}

export type RtStop = { stopId: string; time: number; skipped: boolean };
export type RtTrip = { trip: string; canceled: boolean; boat: string; stops: RtStop[] };
export type RtVehicle = {
  id: string; name: string; trip: string; lat: number; lon: number; bearing: number | null; at: number;
};
export type RtAlert = { id: string; header: string; description: string; routes: string[]; url: string };
export type RtFeed = { at: number; trips: RtTrip[]; vehicles: RtVehicle[]; alerts: RtAlert[] };

function readTrip(bytes: Uint8Array) {
  const out = { trip: "", canceled: false };
  each(bytes, (f, v) => {
    if (f === 1) out.trip = v.str();
    else if (f === 4) out.canceled = v.int() === 3;
  });
  return out;
}

function readVehicleName(bytes: Uint8Array) {
  const out = { id: "", name: "" };
  each(bytes, (f, v) => {
    if (f === 1) out.id = v.str();
    else if (f === 2) out.name = v.str();
  });
  return out;
}

function readEventTime(bytes: Uint8Array) {
  let time = 0;
  each(bytes, (f, v) => {
    if (f === 2) time = v.int();
  });
  return time;
}

function readStop(bytes: Uint8Array): RtStop {
  const out = { stopId: "", time: 0, skipped: false };
  let arrival = 0;
  each(bytes, (f, v) => {
    if (f === 4) out.stopId = v.str();
    else if (f === 2) arrival = readEventTime(v.bytes());
    else if (f === 3) out.time = readEventTime(v.bytes());
    else if (f === 5) out.skipped = v.int() === 1;
  });
  out.time ||= arrival;
  return out;
}

function translated(bytes: Uint8Array) {
  let out = "";
  each(bytes, (f, v) => {
    if (f !== 1) return;
    let value = "";
    each(v.bytes(), (g, w) => {
      if (g === 1) value = w.str();
    });
    out ||= value;
  });
  return out;
}

export function readFeed(bytes: Uint8Array): RtFeed {
  const feed: RtFeed = { at: 0, trips: [], vehicles: [], alerts: [] };
  each(bytes, (f, v) => {
    if (f === 1) {
      each(v.bytes(), (g, w) => {
        if (g === 3) feed.at = w.int();
      });
    } else if (f === 2) {
      let id = "";
      each(v.bytes(), (g, w) => {
        if (g === 1) id = w.str();
        else if (g === 3) {
          const trip: RtTrip = { trip: "", canceled: false, boat: "", stops: [] };
          each(w.bytes(), (h, x) => {
            if (h === 1) Object.assign(trip, readTrip(x.bytes()));
            else if (h === 2) trip.stops.push(readStop(x.bytes()));
            else if (h === 3) trip.boat = readVehicleName(x.bytes()).id;
          });
          feed.trips.push(trip);
        } else if (g === 4) {
          const boat: RtVehicle = { id, name: "", trip: "", lat: 0, lon: 0, bearing: null, at: 0 };
          each(w.bytes(), (h, x) => {
            if (h === 1) boat.trip = readTrip(x.bytes()).trip;
            else if (h === 2) {
              each(x.bytes(), (k, y) => {
                if (k === 1) boat.lat = y.float();
                else if (k === 2) boat.lon = y.float();
                else if (k === 3) boat.bearing = y.float();
              });
            } else if (h === 5) boat.at = x.int();
            else if (h === 8) Object.assign(boat, readVehicleName(x.bytes()));
          });
          feed.vehicles.push(boat);
        } else if (g === 5) {
          const alert: RtAlert = { id, header: "", description: "", routes: [], url: "" };
          each(w.bytes(), (h, x) => {
            if (h === 5) {
              each(x.bytes(), (k, y) => {
                if (k === 2) alert.routes.push(y.str());
              });
            } else if (h === 8) alert.url = translated(x.bytes());
            else if (h === 10) alert.header = translated(x.bytes());
            else if (h === 11) alert.description = translated(x.bytes());
          });
          feed.alerts.push(alert);
        }
      });
    }
  });
  return feed;
}
