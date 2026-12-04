import { Suspense, useMemo, useRef, useState } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { Html, OrbitControls, RoundedBox } from "@react-three/drei";
import { DoubleSide, Shape, ShapeGeometry, type MeshBasicMaterial } from "three";
import type { ContactCluster, FootPattern, Sensor } from "./sensorModel";

const MAT_WIDTH = 5.2;
const MAT_DEPTH = 3.2;
const SENSOR_COLUMNS = 10;
const SENSOR_ROWS = 6;

function gridPosition(row: number, column: number): [number, number, number] {
  return [
    -MAT_WIDTH / 2 + ((column + 0.5) / SENSOR_COLUMNS) * MAT_WIDTH,
    0.09,
    -MAT_DEPTH / 2 + ((row + 0.5) / SENSOR_ROWS) * MAT_DEPTH,
  ];
}

function SensorPoint({
  sensor,
  heatmap,
  onSelect,
}: {
  sensor: Sensor;
  heatmap: boolean;
  onSelect: (sensor: Sensor) => void;
}) {
  const material = useRef<MeshBasicMaterial>(null);
  const [hovered, setHovered] = useState(false);
  const position = gridPosition(sensor.gridRow, sensor.gridColumn);
  const intensity = sensor.pressureIntensity;

  useFrame(() => {
    if (material.current && sensor.pressed) {
      material.current.opacity = 0.82 + Math.sin(performance.now() * 0.0034) * 0.15;
    }
  });

  return (
    <group
      position={position}
      onClick={(event) => {
        event.stopPropagation();
        onSelect(sensor);
      }}
      onPointerOver={(event) => {
        event.stopPropagation();
        setHovered(true);
        document.body.style.cursor = "pointer";
      }}
      onPointerOut={() => {
        setHovered(false);
        document.body.style.cursor = "auto";
      }}
    >
      <mesh position={[0, 0, 0]}>
        <cylinderGeometry args={[0.074, 0.08, 0.016, 24]} />
        <meshStandardMaterial
          color={sensor.pressed ? "#0e6475" : hovered ? "#506a83" : "#31485e"}
          metalness={0.55}
          roughness={0.38}
        />
      </mesh>
      <mesh position={[0, 0.03, 0]} renderOrder={10} scale={sensor.pressed && heatmap ? 0.85 + intensity * 0.45 : 1}>
        <sphereGeometry args={[sensor.pressed ? 0.07 : 0.062, 18, 14]} />
        <meshBasicMaterial
          ref={material}
          color={sensor.pressed ? "#20dffc" : hovered ? "#d5efff" : "#aac9e2"}
          transparent
          opacity={sensor.pressed ? 0.9 : 1}
          depthTest={false}
        />
      </mesh>
      {sensor.pressed && (
        <mesh position={[0, 0.03, 0]} renderOrder={4}>
          <sphereGeometry args={[0.115 + intensity * 0.045, 18, 14]} />
          <meshBasicMaterial
            color={heatmap ? "#00d9ff" : "#54eaff"}
            transparent
            opacity={0.075 + intensity * 0.08}
            depthWrite={false}
            depthTest={false}
          />
        </mesh>
      )}
    </group>
  );
}

function FootprintOverlay({
  cluster,
  pattern,
}: {
  cluster: ContactCluster;
  pattern: FootPattern;
}) {
  const geometry = useMemo(() => {
    const shape = new Shape();
    shape.moveTo(-0.2, -0.5);
    shape.bezierCurveTo(-0.33, -0.35, -0.28, 0.1, -0.25, 0.4);
    shape.bezierCurveTo(-0.23, 0.64, -0.08, 0.72, 0, 0.68);
    shape.bezierCurveTo(0.1, 0.78, 0.23, 0.66, 0.24, 0.42);
    shape.bezierCurveTo(0.27, 0.1, 0.31, -0.36, 0.19, -0.5);
    shape.bezierCurveTo(0.1, -0.62, -0.1, -0.62, -0.2, -0.5);
    return new ShapeGeometry(shape, 16);
  }, []);

  const [x, , z] = gridPosition(cluster.centerRow, cluster.centerColumn);
  const scale = 0.78 + Math.min(cluster.sensors.length, 6) * 0.055;
  const rotation = pattern === "rotated" ? Math.PI / 5 : pattern === "partial" ? -0.12 : 0;

  return (
    <mesh
      geometry={geometry}
      position={[x, 0.067, z]}
      rotation={[-Math.PI / 2, rotation, 0]}
      scale={[scale, scale, scale]}
      renderOrder={11}
    >
      <meshBasicMaterial
        color="#48e7ff"
        side={DoubleSide}
        transparent
        opacity={0.32 + cluster.intensity * 0.2}
        depthWrite={false}
        depthTest={false}
      />
    </mesh>
  );
}

function MatModel({
  sensors,
  clusters,
  heatmap,
  pattern,
  onSensorSelect,
}: {
  sensors: Sensor[];
  clusters: ContactCluster[];
  heatmap: boolean;
  pattern: FootPattern;
  onSensorSelect: (sensor: Sensor) => void;
}) {
  return (
    <>
      <ambientLight intensity={0.75} color="#b4d7ed" />
      <directionalLight position={[3.5, 6, 4]} intensity={2.2} color="#d5f4ff" />
      <pointLight position={[-2.2, 1.2, 1]} intensity={5} color="#00bfe5" distance={7} />
      <pointLight position={[2.4, 1, -1.6]} intensity={3} color="#8c68ff" distance={6} />
      <RoundedBox args={[5.45, 0.24, 3.45]} radius={0.16} smoothness={5} position={[0, -0.115, 0]}>
        <meshStandardMaterial color="#263448" metalness={0.6} roughness={0.32} />
      </RoundedBox>
      <RoundedBox args={[5.25, 0.06, 3.25]} radius={0.12} smoothness={5} position={[0, 0.025, 0]}>
        <meshStandardMaterial color="#111b29" metalness={0.14} roughness={0.82} />
      </RoundedBox>
      <mesh position={[0, 0.057, 0]}>
        <boxGeometry args={[5.08, 0.004, 3.08]} />
        <meshStandardMaterial color="#132030" roughness={0.9} />
      </mesh>
      <mesh position={[0, 0.061, 0]}>
        <boxGeometry args={[0.012, 0.004, 3.02]} />
        <meshBasicMaterial color="#8ba7c0" transparent opacity={0.25} />
      </mesh>
      <mesh position={[0, 0.061, 0]}>
        <boxGeometry args={[5.02, 0.004, 0.012]} />
        <meshBasicMaterial color="#8ba7c0" transparent opacity={0.25} />
      </mesh>
      {[
        { id: 1, x: -1.28, z: -0.78 },
        { id: 2, x: 1.28, z: -0.78 },
        { id: 3, x: -1.28, z: 0.78 },
        { id: 4, x: 1.28, z: 0.78 },
      ].map((zone) => (
        <Html
          key={zone.id}
          center
          distanceFactor={5}
          position={[zone.x, 0.065, zone.z]}
          style={{ pointerEvents: "none" }}
        >
          <div className="mat-zone-label">
            <span>ZONE 0{zone.id}</span>
          </div>
        </Html>
      ))}
      {clusters.map((cluster) => (
        <FootprintOverlay cluster={cluster} key={cluster.id} pattern={pattern} />
      ))}
      {sensors.map((sensor) => (
        <SensorPoint
          heatmap={heatmap}
          key={sensor.id}
          onSelect={onSensorSelect}
          sensor={sensor}
        />
      ))}
      <OrbitControls
        makeDefault
        enableDamping
        dampingFactor={0.08}
        minDistance={4.5}
        maxDistance={8}
        minPolarAngle={Math.PI / 4}
        maxPolarAngle={Math.PI / 2.2}
        target={[0, 0, 0]}
      />
    </>
  );
}

export default function MatScene({
  sensors,
  clusters,
  heatmap,
  pattern,
  onSensorSelect,
  large = false,
}: {
  sensors: Sensor[];
  clusters: ContactCluster[];
  heatmap: boolean;
  pattern: FootPattern;
  onSensorSelect: (sensor: Sensor) => void;
  large?: boolean;
}) {
  return (
    <div className={`mat-canvas ${large ? "mat-canvas-large" : ""}`}>
      <Canvas
        camera={{ position: [3.7, 4.1, 5.8], fov: 34 }}
        dpr={[1, 1.5]}
        fallback={<div className="mat-3d-fallback">3D preview requires WebGL support.</div>}
      >
        <Suspense fallback={null}>
          <MatModel
            clusters={clusters}
            heatmap={heatmap}
            onSensorSelect={onSensorSelect}
            pattern={pattern}
            sensors={sensors}
          />
        </Suspense>
      </Canvas>
      <div className="mat-canvas-hint">DRAG TO ORBIT <span>·</span> SCROLL TO ZOOM</div>
      {clusters.length > 0 && (
        <div className="mat-contact-badge">
          <span /> {clusters.length} possible contact {clusters.length === 1 ? "region" : "regions"}
        </div>
      )}
    </div>
  );
}

export function RoomScene({
  sensors,
  clusters,
  pattern,
  onSensorSelect,
}: {
  sensors: Sensor[];
  clusters: ContactCluster[];
  pattern: FootPattern;
  onSensorSelect: (sensor: Sensor) => void;
}) {
  return (
    <Canvas
      camera={{ position: [6.8, 5.2, 7.2], fov: 36 }}
      dpr={[1, 1.5]}
      fallback={<div className="mat-3d-fallback">3D preview requires WebGL support.</div>}
    >
      <Suspense fallback={null}>
        <ambientLight intensity={0.78} color="#c6d9ef" />
        <directionalLight position={[4, 7, 5]} intensity={2} color="#d5f4ff" />
        <pointLight position={[-2, 2, 1]} intensity={4} color="#00bfe5" distance={9} />
        <mesh position={[0, -0.15, 0]}>
          <boxGeometry args={[7, 0.18, 5]} />
          <meshStandardMaterial color="#172334" roughness={0.82} />
        </mesh>
        <mesh position={[0, 1.05, -2.52]}>
          <boxGeometry args={[7, 2.4, 0.08]} />
          <meshStandardMaterial color="#253247" transparent opacity={0.72} roughness={0.9} />
        </mesh>
        <mesh position={[-3.48, 1.05, 0]}>
          <boxGeometry args={[0.08, 2.4, 5]} />
          <meshStandardMaterial color="#253247" transparent opacity={0.52} roughness={0.9} />
        </mesh>
        <mesh position={[0, -0.045, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[7, 5]} />
          <meshBasicMaterial color="#708199" wireframe transparent opacity={0.13} />
        </mesh>
        <group position={[0, -0.025, 0]} scale={0.55}>
          <RoundedBox args={[5.45, 0.24, 3.45]} radius={0.16} smoothness={5} position={[0, -0.115, 0]}>
            <meshStandardMaterial color="#263448" metalness={0.6} roughness={0.32} />
          </RoundedBox>
          <RoundedBox args={[5.25, 0.06, 3.25]} radius={0.12} smoothness={5} position={[0, 0.025, 0]}>
            <meshStandardMaterial color="#111b29" metalness={0.14} roughness={0.82} />
          </RoundedBox>
          {clusters.map((cluster) => (
            <FootprintOverlay cluster={cluster} key={cluster.id} pattern={pattern} />
          ))}
          {sensors.map((sensor) => (
            <SensorPoint
              heatmap
              key={sensor.id}
              onSelect={onSensorSelect}
              sensor={sensor}
            />
          ))}
        </group>
        <OrbitControls
          makeDefault
          enableDamping
          dampingFactor={0.08}
          minDistance={6}
          maxDistance={11}
          minPolarAngle={Math.PI / 4}
          maxPolarAngle={Math.PI / 2.15}
          target={[0, 0.5, 0]}
        />
      </Suspense>
    </Canvas>
  );
}
