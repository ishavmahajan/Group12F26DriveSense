import {
  Camera,
  GeoJSONSource,
  Layer,
  Map,
  RasterSource,
  type StyleSpecification,
} from '@maplibre/maplibre-react-native';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import { TripColors } from '@/constants/theme';
import type { GpsReading } from '@/types/trip';

const OPENSTREETMAP_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const OPENSTREETMAP_ATTRIBUTION = '© OpenStreetMap contributors';
const OPENSTREETMAP_COPYRIGHT_URL = 'https://www.openstreetmap.org/copyright';
const HIGH_SPEED_THRESHOLD_MPS = 30;

const EMPTY_MAP_STYLE = {
  version: 8,
  sources: {},
  layers: [
    {
      id: 'background',
      type: 'background',
      paint: { 'background-color': '#EAF1E8' },
    },
  ],
} satisfies StyleSpecification;

export function TripRouteMap({ readings }: { readings: GpsReading[] }) {
  if (readings.length === 0) {
    return (
      <View style={styles.empty}>
        <Text style={styles.emptyTitle}>Route unavailable</Text>
        <Text style={styles.emptyMessage}>This trip has no saved GPS readings.</Text>
      </View>
    );
  }

  const coordinates = readings.map(
    ({ longitude, latitude }) => [longitude, latitude] as [number, number],
  );
  const highSpeedCoordinates = readings
    .filter((reading) => (reading.speed_mps ?? 0) >= HIGH_SPEED_THRESHOLD_MPS)
    .map(({ longitude, latitude }) => [longitude, latitude] as [number, number]);
  const [startCoordinate] = coordinates;
  const endCoordinate = coordinates[coordinates.length - 1];

  return (
    <View>
      <View style={styles.header}>
        <Text style={styles.title}>Route map</Text>
        <Text style={styles.meta}>{readings.length} GPS points</Text>
      </View>
      <View
        style={styles.mapContainer}
        accessibilityLabel={`Trip route with ${readings.length} GPS points and ${highSpeedCoordinates.length} high-speed events`}>
        <Map
          style={styles.map}
          mapStyle={EMPTY_MAP_STYLE}
          attribution={false}
          logo={false}
          touchRotate={false}
          touchPitch={false}>
          <Camera
            initialViewState={{
              bounds: getPaddedBounds(coordinates),
              padding: { top: 36, right: 36, bottom: 36, left: 36 },
            }}
          />
          <RasterSource
            id="openstreetmap"
            tiles={[OPENSTREETMAP_TILE_URL]}
            tileSize={256}
            minzoom={0}
            maxzoom={19}
            attribution={OPENSTREETMAP_ATTRIBUTION}>
            <Layer id="openstreetmap-tiles" type="raster" />
          </RasterSource>
          <GeoJSONSource id="trip-route" data={lineFeature(coordinates)}>
            <Layer
              id="trip-route-line"
              type="line"
              layout={{ 'line-cap': 'round', 'line-join': 'round' }}
              paint={{ 'line-color': TripColors.green, 'line-width': 5 }}
            />
          </GeoJSONSource>
          {highSpeedCoordinates.length > 0 ? (
            <PointLayer id="high-speed-events" coordinates={highSpeedCoordinates} color="#C53B32" radius={6} />
          ) : null}
          <PointLayer id="trip-start" coordinates={[startCoordinate]} color="#168A55" radius={8} />
          <PointLayer id="trip-end" coordinates={[endCoordinate]} color="#2457C5" radius={8} />
        </Map>
        <Pressable
          accessibilityRole="link"
          accessibilityLabel="Open OpenStreetMap copyright information"
          onPress={() => void Linking.openURL(OPENSTREETMAP_COPYRIGHT_URL)}
          style={styles.attribution}>
          <Text style={styles.attributionText}>{OPENSTREETMAP_ATTRIBUTION}</Text>
        </Pressable>
      </View>
      <View style={styles.legend}>
        <Text style={styles.legendText}>● Start</Text>
        <Text style={styles.endText}>● End</Text>
        {highSpeedCoordinates.length ? <Text style={styles.eventText}>● High speed (108+ km/h)</Text> : null}
      </View>
    </View>
  );
}

function PointLayer({
  id,
  coordinates,
  color,
  radius,
}: {
  id: string;
  coordinates: [number, number][];
  color: string;
  radius: number;
}) {
  return (
    <GeoJSONSource id={`${id}-source`} data={pointCollection(coordinates)}>
      <Layer
        id={`${id}-layer`}
        type="circle"
        paint={{
          'circle-color': color,
          'circle-radius': radius,
          'circle-stroke-color': '#FFFFFF',
          'circle-stroke-width': 2,
        }}
      />
    </GeoJSONSource>
  );
}

function lineFeature(coordinates: [number, number][]): GeoJSON.Feature<GeoJSON.LineString> {
  return {
    type: 'Feature',
    properties: {},
    geometry: {
      type: 'LineString',
      coordinates: coordinates.length === 1 ? [coordinates[0], coordinates[0]] : coordinates,
    },
  };
}

function pointCollection(coordinates: [number, number][]): GeoJSON.FeatureCollection<GeoJSON.Point> {
  return {
    type: 'FeatureCollection',
    features: coordinates.map((coordinate) => ({
      type: 'Feature',
      properties: {},
      geometry: { type: 'Point', coordinates: coordinate },
    })),
  };
}

function getPaddedBounds(coordinates: [number, number][]): [number, number, number, number] {
  const longitudes = coordinates.map(([longitude]) => longitude);
  const latitudes = coordinates.map(([, latitude]) => latitude);
  let west = Math.min(...longitudes);
  let east = Math.max(...longitudes);
  let south = Math.min(...latitudes);
  let north = Math.max(...latitudes);
  const minimumSpan = 0.002;

  if (east - west < minimumSpan) {
    const center = (east + west) / 2;
    west = center - minimumSpan / 2;
    east = center + minimumSpan / 2;
  }
  if (north - south < minimumSpan) {
    const center = (north + south) / 2;
    south = center - minimumSpan / 2;
    north = center + minimumSpan / 2;
  }

  return [west, south, east, north];
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 },
  title: { color: TripColors.text, fontSize: 18, fontWeight: '700' },
  meta: { color: TripColors.muted, fontSize: 12, fontWeight: '600' },
  mapContainer: { height: 260, borderRadius: 18, overflow: 'hidden', backgroundColor: '#EAF1E8' },
  map: { flex: 1 },
  attribution: {
    position: 'absolute',
    right: 6,
    bottom: 5,
    borderRadius: 3,
    backgroundColor: 'rgba(255, 255, 255, 0.88)',
    paddingHorizontal: 5,
    paddingVertical: 2,
  },
  attributionText: { color: '#34423C', fontSize: 9, fontWeight: '600' },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 10 },
  legendText: { color: '#168A55', fontSize: 12, fontWeight: '700' },
  endText: { color: '#2457C5', fontSize: 12, fontWeight: '700' },
  eventText: { color: '#A72D26', fontSize: 12, fontWeight: '700' },
  empty: { borderRadius: 18, padding: 20, backgroundColor: TripColors.badge, gap: 4 },
  emptyTitle: { color: TripColors.text, fontSize: 16, fontWeight: '700' },
  emptyMessage: { color: TripColors.muted, fontSize: 13 },
});
