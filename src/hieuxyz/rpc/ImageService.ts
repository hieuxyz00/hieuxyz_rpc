import axios, { AxiosInstance, AxiosError } from 'axios';
import * as fs from 'fs';
import FormData from 'form-data';
import { logger } from '../utils/logger';

export const DEFAULT_IMAGE_SERVICE_URL = 'https://rpc-api.hieuxyz.workers.dev';

export interface DiscordAsset {
    id: string;
    type: number;
    name: string;
}

export interface UploadResult {
    id: string;
    message_id?: string;
}

/**
 * A service to handle external image proxying and local image uploading.
 * Interact with a backend API service to manage image assets.
 */
export class ImageService {
    private apiClient: AxiosInstance;

    /**
     * Create an ImageService instance.
     * @param apiBaseUrl - The base URL of the image upload/proxy API.
     */
    constructor(
        apiBaseUrl: string = DEFAULT_IMAGE_SERVICE_URL,
        private discordApiBaseUrl = 'https://discord.com/api/v10',
    ) {
        this.apiClient = axios.create({
            baseURL: apiBaseUrl,
            timeout: 30000,
        });
    }

    /**
     * Get an asset key proxy for an external image URL.
     * @param url - URL of external image.
     * @returns {Promise<UploadResult | undefined>} Asset key resolved or undefined if failed.
     */
    public async getExternalUrl(url: string): Promise<UploadResult | undefined> {
        try {
            const response = await this.apiClient.get('/image', { params: { url } });
            if (response.data && response.data.status === 200 && response.data.id) {
                return { id: response.data.id };
            }
        } catch (error) {
            logger.error(`Unable to get external proxy URL for ${url}: ${error}`);
        }
        return undefined;
    }

    /**
     * Upload an image from the local file system to the image service.
     * @param filePath - Path to the image file.
     * @param fileName - File name to use when uploading.
     * @returns {Promise<UploadResult | undefined>} Asset key resolved or undefined if failed.
     */
    public async uploadImage(filePath: string, fileName: string): Promise<UploadResult | undefined> {
        try {
            if (!fs.existsSync(filePath)) {
                logger.error(`File not found at path: ${filePath}`);
                return undefined;
            }

            const form = new FormData();
            form.append('file', fs.createReadStream(filePath));
            form.append('file_name', fileName);

            const response = await this.apiClient.post('/upload', form, {
                headers: {
                    ...form.getHeaders(),
                },
            });

            if (response.data && response.data.status === 200 && response.data.id) {
                return {
                    id: response.data.id,
                    message_id: response.data.message_id,
                };
            }
        } catch (error) {
            logger.error(`Unable to upload image ${fileName}: ${error}`);
        }
        return undefined;
    }

    /**
     * Requests a new signed URL for an expired or expiring attachment asset.
     * @param assetId The asset ID part of the URL (e.g., "channel_id/message_id/filename.ext...")
     * @returns {Promise<string | undefined>} The new asset key or undefined if it failed.
     */
    public async renewImage(assetId: string): Promise<string | undefined> {
        try {
            const response = await this.apiClient.post('/renew', { asset_id: assetId });
            if (response.data && response.data.status === 200 && response.data.id) {
                logger.info(`Successfully renewed asset: ${assetId}`);
                return response.data.id;
            }
        } catch (error) {
            const err = error as AxiosError;
            logger.error(`Failed to renew asset ${assetId}: ${err.response?.data || err.message}`);
        }
        return undefined;
    }

    /**
     * Fetch all assets for a specific Discord Application.
     * @param applicationId - The ID of the application.
     * @returns {Promise<DiscordAsset[]>} List of assets (id, name, type).
     */
    public async fetchApplicationAssets(applicationId: string): Promise<DiscordAsset[]> {
        try {
            const url = `${this.discordApiBaseUrl}/oauth2/applications/${applicationId}/assets`;
            const response = await axios.get<DiscordAsset[]>(url, { timeout: 30000 });
            return Array.isArray(response.data) ? response.data : [];
        } catch (error) {
            const err = error as AxiosError;
            logger.error(
                `Failed to fetch assets for application ${applicationId}: ${err.message}. Ensure the App ID is correct.`,
            );
            return [];
        }
    }
}
