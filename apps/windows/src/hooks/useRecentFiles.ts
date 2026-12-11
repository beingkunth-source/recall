import { useCallback } from 'react';
import { api } from '@/services/api';
import { useApi } from './useApi';

export function useRecentFiles(fileType?: string, limit = 50) {
  return useApi(useCallback(() => {
    const params: Record<string, string> = { limit: String(limit) };
    if (fileType) params.file_type = fileType;
    return api.getFiles(params);
  }, [fileType, limit]));
}
