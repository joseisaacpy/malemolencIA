/**
 * Persistência mínima em IndexedDB só para o teste (o Dexie entra na Etapa 2).
 * Guarda o handle da pasta (cenário B) e Blobs copiados (cenário A).
 */
const DB_NAME = "malemolencia-lab";
const STORE = "kv";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function run<T>(
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = action(db.transaction(STORE, mode).objectStore(STORE));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

export function putValue(key: string, value: unknown): Promise<IDBValidKey> {
  return run("readwrite", (store) => store.put(value, key));
}

export function getValue<T>(key: string): Promise<T | undefined> {
  return run(
    "readonly",
    (store) => store.get(key) as IDBRequest<T | undefined>,
  );
}

export function clearAll(): Promise<undefined> {
  return run("readwrite", (store) => store.clear());
}
