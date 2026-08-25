import React, { useState, useEffect } from 'react';
import { X, Info, Phone, Clock, Shield, Database } from 'lucide-react';

export default function AboutDialog({ onClose }) {
  const [aboutInfo, setAboutInfo] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fetchAboutInfo = async () => {
      try {
        const info = await window.api.help.getAboutInfo();
        setAboutInfo(info);
      } catch (error) {
        console.error('Failed to fetch about info:', error);
      } finally {
        setLoading(false);
      }
    };
    fetchAboutInfo();
  }, []);

  if (loading) {
    return (
      <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
        <div className="bg-white rounded-lg p-8 max-w-md w-full mx-4">
          <div className="animate-pulse space-y-4">
            <div className="h-8 bg-gray-200 rounded"></div>
            <div className="h-4 bg-gray-200 rounded"></div>
            <div className="h-4 bg-gray-200 rounded"></div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
      <div className="bg-white rounded-lg shadow-xl max-w-md w-full mx-4">
        <div className="flex items-center justify-between p-6 border-b">
          <h2 className="text-2xl font-bold text-gray-800">About HotelBarDost POS</h2>
          <button
            onClick={onClose}
            className="p-2 hover:bg-gray-100 rounded-full transition-colors"
          >
            <X className="w-5 h-5 text-gray-500" />
          </button>
        </div>

        <div className="p-6 space-y-6">
          {/* Logo and Name */}
          <div className="text-center">
            <div className="w-20 h-20 bg-amber-500 rounded-full mx-auto flex items-center justify-center mb-4">
              <span className="text-white text-3xl font-bold">H</span>
            </div>
            <h3 className="text-xl font-bold text-gray-800">{aboutInfo?.name}</h3>
            <p className="text-gray-600 text-sm mt-1">{aboutInfo?.description}</p>
          </div>

          {/* Version Info */}
          <div className="bg-gray-50 rounded-lg p-4">
            <div className="flex items-center gap-3 mb-3">
              <Info className="w-5 h-5 text-amber-600" />
              <span className="font-semibold text-gray-700">Version Information</span>
            </div>
            <div className="space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-gray-600">Version:</span>
                <span className="font-medium">{aboutInfo?.version}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-600">Electron:</span>
                <span className="font-medium">{aboutInfo?.electronVersion}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-600">Node:</span>
                <span className="font-medium">{aboutInfo?.nodeVersion}</span>
              </div>
            </div>
          </div>

          {/* License Info */}
          <div className="bg-amber-50 rounded-lg p-4">
            <div className="flex items-center gap-3 mb-3">
              <Shield className="w-5 h-5 text-amber-600" />
              <span className="font-semibold text-gray-700">License</span>
            </div>
            <p className="text-sm text-gray-700">{aboutInfo?.license}</p>
          </div>

          {/* Support Info */}
          <div className="bg-blue-50 rounded-lg p-4">
            <div className="flex items-center gap-3 mb-3">
              <Phone className="w-5 h-5 text-blue-600" />
              <span className="font-semibold text-gray-700">Support</span>
            </div>
            <div className="space-y-2 text-sm">
              <div className="flex items-center gap-2">
                <span className="text-gray-600">Contact:</span>
                <span className="font-medium">{aboutInfo?.supportContact}</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-gray-600">Phone:</span>
                <span className="font-medium">{aboutInfo?.supportPhone}</span>
              </div>
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-blue-600" />
                <span className="text-gray-600">Hours:</span>
                <span className="font-medium">{aboutInfo?.supportHours}</span>
              </div>
            </div>
          </div>

          {/* Company Info */}
          <div className="text-center pt-4 border-t">
            <p className="text-sm text-gray-600">{aboutInfo?.company}</p>
            <p className="text-xs text-gray-500 mt-1">© {new Date().getFullYear()} All rights reserved</p>
          </div>
        </div>
      </div>
    </div>
  );
}
