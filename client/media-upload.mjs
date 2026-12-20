import { upload } from '@vercel/blob/client';
export function sendFile(path, file, proof, onUploadProgress) {
  return upload(path, file, {
    access: 'public', handleUploadUrl: '/api/car-media',
    clientPayload: proof, onUploadProgress
  });
}
