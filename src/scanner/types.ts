export interface CardMatch {
  imageId: number;
  cardId: number;
  name: string;
  score: number;
}

export interface CardIndexEntry {
  image_id: number;
  card_id: number;
  name: string;
}

export interface CardRecognizer {
  init(): Promise<void>;
  recognize(crop: ImageBitmap | Blob): Promise<CardMatch[]>;
  dispose(): Promise<void>;
}
