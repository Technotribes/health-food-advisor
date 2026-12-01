import {
  Timestamp,
  type CollectionReference,
  type DocumentData,
  type DocumentSnapshot,
  type OrderByDirection,
  type Query,
  type WhereFilterOp,
} from "firebase-admin/firestore";
import { db } from "../config/firebase";

/** Fields every stored document gets automatically. */
export interface Timestamps {
  createdAt: Date;
  updatedAt: Date;
}

/** A document as returned by a model: its data plus `id` and timestamps. */
export type WithId<T> = T & Timestamps & { id: string };

type Field<T> = Extract<keyof (T & Timestamps), string>;

export interface WhereClause<T> {
  field: Field<T>;
  op: WhereFilterOp;
  value: unknown;
}

export interface ListOptions<T> {
  where?: WhereClause<T>[];
  orderBy?: { field: Field<T>; direction?: OrderByDirection };
  limit?: number;
  /** Id of the last document of the previous page. */
  cursor?: string;
}

export interface Page<T> {
  items: WithId<T>[];
  nextCursor: string | null;
}

const MAX_PAGE_SIZE = 100;
const DEFAULT_PAGE_SIZE = 20;
// gRPC status code Firestore returns when updating a missing document.
const GRPC_NOT_FOUND = 5;

/** Recursively turns Firestore Timestamps into JS Dates. */
const fromFirestore = (value: unknown): unknown => {
  if (value instanceof Timestamp) return value.toDate();
  if (Array.isArray(value)) return value.map(fromFirestore);
  if (value !== null && typeof value === "object" && value.constructor === Object) {
    return Object.fromEntries(
      Object.entries(value).map(([key, inner]) => [key, fromFirestore(inner)]),
    );
  }
  return value;
};

/** Drops fields callers must never write directly (id and timestamps). */
const stripMeta = (data: object): DocumentData => {
  const { id: _id, createdAt: _createdAt, updatedAt: _updatedAt, ...rest } =
    data as Record<string, unknown>;
  return rest;
};

/**
 * Thin, typed wrapper around one Firestore collection.
 * Extend it per collection: `class FoodModel extends BaseModel<Food> {}`.
 */
export class BaseModel<T extends object> {
  constructor(readonly collectionName: string) {}

  protected get collection(): CollectionReference<DocumentData> {
    return db.collection(this.collectionName);
  }

  protected toEntity(snapshot: DocumentSnapshot): WithId<T> | null {
    if (!snapshot.exists) return null;
    return { ...(fromFirestore(snapshot.data()) as T & Timestamps), id: snapshot.id };
  }

  /** Creates a document. Pass `id` to choose it (e.g. a Firebase Auth uid). */
  async create(data: T, id?: string): Promise<WithId<T>> {
    const now = new Date();
    const ref = id ? this.collection.doc(id) : this.collection.doc();
    // create() fails if the document already exists, so nothing is overwritten.
    await ref.create({ ...stripMeta(data), createdAt: now, updatedAt: now });
    return { ...data, id: ref.id, createdAt: now, updatedAt: now };
  }

  async findById(id: string): Promise<WithId<T> | null> {
    return this.toEntity(await this.collection.doc(id).get());
  }

  async findOne(where: WhereClause<T>[]): Promise<WithId<T> | null> {
    const { items } = await this.list({ where, limit: 1 });
    return items[0] ?? null;
  }

  async list(options: ListOptions<T> = {}): Promise<Page<T>> {
    const limit = Math.min(Math.max(options.limit ?? DEFAULT_PAGE_SIZE, 1), MAX_PAGE_SIZE);
    let query: Query = this.collection;

    for (const { field, op, value } of options.where ?? []) {
      query = query.where(field, op, value);
    }
    if (options.orderBy) {
      query = query.orderBy(options.orderBy.field, options.orderBy.direction ?? "asc");
    }
    if (options.cursor) {
      const cursor = await this.collection.doc(options.cursor).get();
      if (cursor.exists) query = query.startAfter(cursor);
    }

    // Fetch one extra document to know whether another page exists.
    const snapshot = await query.limit(limit + 1).get();
    const docs = snapshot.docs.slice(0, limit);
    const hasMore = snapshot.docs.length > limit;

    return {
      items: docs.map((doc) => this.toEntity(doc) as WithId<T>),
      nextCursor: hasMore ? (docs.at(-1)?.id ?? null) : null,
    };
  }

  /** Partially updates a document. Returns `null` if it does not exist. */
  async update(id: string, data: Partial<T>): Promise<WithId<T> | null> {
    const ref = this.collection.doc(id);
    try {
      await ref.update({ ...stripMeta(data), updatedAt: new Date() });
    } catch (error) {
      if ((error as { code?: unknown }).code === GRPC_NOT_FOUND) return null;
      throw error;
    }
    return this.toEntity(await ref.get());
  }

  /** Deletes a document. Returns `false` if it did not exist. */
  async delete(id: string): Promise<boolean> {
    const ref = this.collection.doc(id);
    const snapshot = await ref.get();
    if (!snapshot.exists) return false;
    await ref.delete();
    return true;
  }
}
