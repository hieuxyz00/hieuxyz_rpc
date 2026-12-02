import { ImageService, UploadResult } from './ImageService';
import * as path from 'path';

/**
 * Base abstract class for all RPC image types.
 */
export abstract class RpcImage {
    /**
     * Resolve the image into an asset key that Discord can understand.
     * @param imageService - An instance of ImageService to handle uploads or proxies.
     * @returns {Promise<UploadResult | undefined>} Asset key has been resolved.
     */
    abstract resolve(imageService: ImageService): Promise<UploadResult | undefined>;

    /**
     * Gets a unique key for this image instance, used for caching.
     * @returns {string} A unique identifier for the image source.
     */
    abstract getCacheKey(): string;
}

/**
 * Represents an image that already exists on Discord's servers (e.g., via proxy or previous upload).
 */
export class DiscordImage extends RpcImage {
    constructor(private imageKey: string) {
        super();
    }

    async resolve(): Promise<UploadResult | undefined> {
        const key = this.imageKey.startsWith('mp:') ? this.imageKey : `mp:${this.imageKey}`;
        return { id: key };
    }

    getCacheKey(): string {
        return `discord:${this.imageKey}`;
    }
}

/**
 * Represents an image from an external URL.
 */
export class ExternalImage extends RpcImage {
    constructor(private url: string) {
        super();
    }

    async resolve(imageService: ImageService): Promise<UploadResult | undefined> {
        return imageService.getExternalUrl(this.url);
    }

    getCacheKey(): string {
        return `external:${this.url}`;
    }
}

/**
 * Represents an image from the local file system.
 * Images will be uploaded via ImageService.
 */
export class LocalImage extends RpcImage {
    private fileName: string;

    constructor(
        private filePath: string,
        fileName?: string,
    ) {
        super();
        this.fileName = fileName || path.basename(filePath);
    }

    async resolve(imageService: ImageService): Promise<UploadResult | undefined> {
        return imageService.uploadImage(this.filePath, this.fileName);
    }

    getCacheKey(): string {
        return `local:${this.filePath}:${this.fileName}`;
    }
}

/**
 * Represents a resolved raw asset key.
 * No further processing required.
 */
export class RawImage extends RpcImage {
    constructor(private assetKey: string) {
        super();
    }

    async resolve(__imageService: ImageService): Promise<UploadResult | undefined> {
        return { id: this.assetKey };
    }

    getCacheKey(): string {
        return `raw:${this.assetKey}`;
    }
}

/**
 * Represents an asset uploaded to the Discord Application (Bot Assets).
 * It will resolve the asset ID by matching the asset name.
 */
export class ApplicationImage extends RpcImage {
    /**
     * @param assetName The name of the asset as defined in the Discord Developer Portal.
     */
    constructor(public assetName: string) {
        super();
    }

    async resolve(__imageService: ImageService): Promise<UploadResult | undefined> {
        return { id: `app_asset:${this.assetName}` };
    }

    getCacheKey(): string {
        return `app_asset:${this.assetName}`;
    }
}
