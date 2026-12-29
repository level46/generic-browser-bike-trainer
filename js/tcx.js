// TCX export (uploads to Strava, Garmin Connect, intervals.icu, TrainingPeaks).

const esc = (s) => String(s).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));

export function buildTcx({ samples, elapsed, dist, work, name }) {
  const start = new Date(samples[0].time).toISOString();
  const points = samples.map((p) => [
    '<Trackpoint>',
    `<Time>${new Date(p.time).toISOString()}</Time>`,
    p.lat != null ? `<Position><LatitudeDegrees>${p.lat.toFixed(7)}</LatitudeDegrees><LongitudeDegrees>${p.lon.toFixed(7)}</LongitudeDegrees></Position>` : '',
    p.ele != null ? `<AltitudeMeters>${p.ele.toFixed(1)}</AltitudeMeters>` : '',
    `<DistanceMeters>${p.dist.toFixed(1)}</DistanceMeters>`,
    p.hr ? `<HeartRateBpm><Value>${Math.round(p.hr)}</Value></HeartRateBpm>` : '',
    `<Cadence>${Math.min(254, Math.round(p.cad))}</Cadence>`,
    `<Extensions><ns3:TPX><ns3:Speed>${p.speed.toFixed(2)}</ns3:Speed><ns3:Watts>${Math.round(p.power)}</ns3:Watts></ns3:TPX></Extensions>`,
    '</Trackpoint>',
  ].join('')).join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2" xmlns:ns3="http://www.garmin.com/xmlschemas/ActivityExtension/v2">
<Activities><Activity Sport="Biking">
<Id>${start}</Id>
<Lap StartTime="${start}">
<TotalTimeSeconds>${Math.round(elapsed)}</TotalTimeSeconds>
<DistanceMeters>${dist.toFixed(1)}</DistanceMeters>
<Calories>${Math.round(work / 1000)}</Calories>
<Intensity>Active</Intensity>
<TriggerMethod>Manual</TriggerMethod>
<Track>
${points}
</Track>
</Lap>
<Notes>${esc(name)}</Notes>
</Activity></Activities>
</TrainingCenterDatabase>
`;
}
