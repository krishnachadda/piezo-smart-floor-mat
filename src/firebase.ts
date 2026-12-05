import { getApps, initializeApp } from "@firebase/app";
import {
  getAuth,
  onAuthStateChanged,
  signInAnonymously,
  type Unsubscribe as AuthUnsubscribe,
} from "@firebase/auth";
import { getDatabase, onValue, ref, type Unsubscribe } from "@firebase/database";
import type { OccupancyMatrix } from "./sensorModel";

export type LiveMatReading = {
  active_count: number;
  flat_map?: string;
  matrix: OccupancyMatrix;
  uptime_ms: number;
};

const apiKey = import.meta.env.VITE_FIREBASE_API_KEY?.trim() ?? "";
const databaseUrl = import.meta.env.VITE_FIREBASE_DATABASE_URL?.trim() ?? "";

export const firebaseConfigured = Boolean(apiKey && databaseUrl);
export const firebaseConfigurationError =
  Boolean(apiKey) !== Boolean(databaseUrl)
    ? "Set both VITE_FIREBASE_API_KEY and VITE_FIREBASE_DATABASE_URL."
    : null;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

export function parseLiveMatReading(value: unknown): LiveMatReading {
  if (!isRecord(value)) {
    throw new Error("Firebase occupancy_mat/live must contain an object.");
  }

  const { active_count: activeCount, flat_map: flatMap, matrix: rawMatrix, uptime_ms: uptimeMs } = value;
  if (!Array.isArray(rawMatrix) || rawMatrix.length !== 6) {
    throw new Error("Firebase matrix must have exactly 6 rows.");
  }

  const matrix = rawMatrix.map((row, rowIndex) => {
    if (!Array.isArray(row) || row.length !== 10) {
      throw new Error(`Firebase matrix row ${rowIndex + 1} must have exactly 10 values.`);
    }
    return row.map((cell, columnIndex) => {
      if (cell !== 0 && cell !== 1) {
        throw new Error(`Firebase matrix value at row ${rowIndex + 1}, column ${columnIndex + 1} must be 0 or 1.`);
      }
      return cell;
    });
  });

  const matrixActiveCount = matrix.reduce(
    (total, row) => total + row.reduce((rowTotal, cell) => rowTotal + cell, 0),
    0,
  );
  if (
    typeof activeCount !== "number" ||
    !Number.isInteger(activeCount) ||
    activeCount !== matrixActiveCount
  ) {
    throw new Error("Firebase active_count does not match the number of active matrix positions.");
  }
  if (typeof uptimeMs !== "number" || !Number.isFinite(uptimeMs) || uptimeMs < 0) {
    throw new Error("Firebase uptime_ms must be a non-negative number.");
  }

  if (flatMap !== undefined) {
    const matrixFlatMap = matrix.map((row) => row.join("")).join("");
    if (typeof flatMap !== "string" || !/^[01]{60}$/.test(flatMap) || flatMap !== matrixFlatMap) {
      throw new Error("Firebase flat_map must match the 6 × 10 matrix.");
    }
  }

  return {
    active_count: activeCount,
    ...(typeof flatMap === "string" ? { flat_map: flatMap } : {}),
    matrix,
    uptime_ms: uptimeMs,
  };
}

export function subscribeToLiveMat(
  onReading: (reading: LiveMatReading) => void,
  onError: (error: Error) => void,
): Unsubscribe {
  if (!firebaseConfigured) {
    throw new Error(
      firebaseConfigurationError ??
        "Set VITE_FIREBASE_API_KEY and VITE_FIREBASE_DATABASE_URL to connect Firebase.",
    );
  }

  const app =
    getApps().find((existingApp) => existingApp.name === "sentra-live-mat") ??
    initializeApp({ apiKey, databaseURL: databaseUrl }, "sentra-live-mat");
  const auth = getAuth(app);
  let disposed = false;
  let authSettled = false;
  let unsubscribeDatabase: Unsubscribe = () => {};
  let unsubscribeAuth: AuthUnsubscribe = () => {};

  const startDatabaseListener = () => {
    if (disposed) return;
    const liveMatRef = ref(getDatabase(app), "occupancy_mat/live");
    unsubscribeDatabase = onValue(
      liveMatRef,
      (snapshot) => {
        try {
          if (!snapshot.exists()) {
            throw new Error("Firebase path occupancy_mat/live has no reading yet.");
          }
          onReading(parseLiveMatReading(snapshot.val()));
        } catch (error) {
          onError(toError(error));
        }
      },
      (error) => onError(toError(error)),
    );
  };

  unsubscribeAuth = onAuthStateChanged(
    auth,
    (user) => {
      if (authSettled) return;
      authSettled = true;
      unsubscribeAuth();
      const authenticated = user
        ? Promise.resolve()
        : signInAnonymously(auth).then(() => undefined);
      authenticated
        .then(startDatabaseListener)
        .catch((error: unknown) => {
          if (!disposed) onError(toError(error));
        });
    },
    (error) => {
      if (authSettled) return;
      authSettled = true;
      unsubscribeAuth();
      if (!disposed) onError(toError(error));
    },
  );
  if (authSettled) unsubscribeAuth();

  return () => {
    disposed = true;
    unsubscribeAuth();
    unsubscribeDatabase();
  };
}
