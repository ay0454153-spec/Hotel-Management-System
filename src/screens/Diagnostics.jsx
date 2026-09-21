import React, { useState, useEffect } from 'react';
import { Cpu, HardDrive, Database, Monitor, Download, RefreshCw, ArrowLeft } from 'lucide-react';

export default function Diagnostics() {
  const [diagnostics, setDiagnostics] = useState(null);
  const [loading, setLoading] = useState(true);

  const fetchDiagnostics = async () => {
    setLoading(true);
    try {
      const data = await window.api.help.getDiagnostics();
      setDiagnostics(data);
    } catch (error) {
      console.error('Failed to fetch diagnostics:', error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchDiagnostics();
  }, []);

  const handleExport = () => {
    const data = JSON.stringify(diagnostics, null, 2);
    const blob = new Blob([data], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `hotelbardost-diagnostics-${new Date().toISOString().split('T')[0]}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const formatBytes = (bytes) => {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return Math.round(bytes / Math.pow(k, i) * 100) / 100 + ' ' + sizes[i];
  };

  if (loading) {
    return (
      <div className="p-8">
        <div className="animate-pulse space-y-4">
          <div className="h-8 bg-gray-200 rounded"></div>
          <div className="h-4 bg-gray-200 rounded"></div>
          <div className="h-4 bg-gray-200 rounded"></div>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto p-8">
      <div className="max-w-4xl mx-auto">
        {/* Header */}
        <div className="flex items-center justify-between mb-8">
          <div className="flex items-center gap-4">
            <button
              onClick={() => window.history.back()}
              className="p-2 hover:bg-gray-100 rounded-full transition-colors"
            >
              <ArrowLeft className="w-6 h-6 text-gray-600" />
            </button>
            <div>
              <h1 className="text-3xl font-bold text-gray-800">System Diagnostics</h1>
              <p className="text-gray-600 mt-1">View system information for troubleshooting</p>
            </div>
          </div>
          <div className="flex gap-2">
            <button
              onClick={fetchDiagnostics}
              className="flex items-center gap-2 px-4 py-2 bg-gray-600 text-white rounded-lg hover:bg-gray-700 transition-colors"
            >
              <RefreshCw className="w-4 h-4" />
              Refresh
            </button>
            <button
              onClick={handleExport}
              className="flex items-center gap-2 px-4 py-2 bg-amber-600 text-white rounded-lg hover:bg-amber-700 transition-colors"
            >
              <Download className="w-4 h-4" />
              Export
            </button>
          </div>
        </div>

        {/* OS Information */}
        <div className="bg-white rounded-lg shadow-md p-6 mb-6">
          <div className="flex items-center gap-3 mb-4">
            <Monitor className="w-6 h-6 text-blue-600" />
            <h2 className="text-xl font-bold text-gray-800">Operating System</h2>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <p className="text-sm text-gray-600">Platform</p>
              <p className="font-semibold text-gray-900">{diagnostics?.os?.platform}</p>
            </div>
            <div>
              <p className="text-sm text-gray-600">Release</p>
              <p className="font-semibold text-gray-900">{diagnostics?.os?.release}</p>
            </div>
            <div>
              <p className="text-sm text-gray-600">Architecture</p>
              <p className="font-semibold text-gray-900">{diagnostics?.os?.arch}</p>
            </div>
          </div>
        </div>

        {/* Application Information */}
        <div className="bg-white rounded-lg shadow-md p-6 mb-6">
          <div className="flex items-center gap-3 mb-4">
            <Cpu className="w-6 h-6 text-purple-600" />
            <h2 className="text-xl font-bold text-gray-800">Application</h2>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <p className="text-sm text-gray-600">Version</p>
              <p className="font-semibold text-gray-900">{diagnostics?.app?.version}</p>
            </div>
            <div>
              <p className="text-sm text-gray-600">Electron Version</p>
              <p className="font-semibold text-gray-900">{diagnostics?.app?.electronVersion}</p>
            </div>
            <div>
              <p className="text-sm text-gray-600">Node Version</p>
              <p className="font-semibold text-gray-900">{diagnostics?.app?.nodeVersion}</p>
            </div>
          </div>
        </div>

        {/* Database Information */}
        <div className="bg-white rounded-lg shadow-md p-6 mb-6">
          <div className="flex items-center gap-3 mb-4">
            <Database className="w-6 h-6 text-green-600" />
            <h2 className="text-xl font-bold text-gray-800">Database</h2>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <p className="text-sm text-gray-600">Status</p>
              <p className={`font-semibold ${diagnostics?.database?.exists ? 'text-green-600' : 'text-red-600'}`}>
                {diagnostics?.database?.exists ? 'Connected' : 'Not Found'}
              </p>
            </div>
            <div>
              <p className="text-sm text-gray-600">Size</p>
              <p className="font-semibold text-gray-900">{formatBytes(diagnostics?.database?.size || 0)}</p>
            </div>
            <div className="col-span-2">
              <p className="text-sm text-gray-600">Path</p>
              <p className="font-mono text-sm text-gray-700 break-all">{diagnostics?.database?.path}</p>
            </div>
          </div>
        </div>

        {/* Memory Information */}
        <div className="bg-white rounded-lg shadow-md p-6 mb-6">
          <div className="flex items-center gap-3 mb-4">
            <HardDrive className="w-6 h-6 text-amber-600" />
            <h2 className="text-xl font-bold text-gray-800">Memory</h2>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <p className="text-sm text-gray-600">Total Memory</p>
              <p className="font-semibold text-gray-900">{formatBytes(diagnostics?.memory?.total || 0)}</p>
            </div>
            <div>
              <p className="text-sm text-gray-600">Free Memory</p>
              <p className="font-semibold text-gray-900">{formatBytes(diagnostics?.memory?.free || 0)}</p>
            </div>
            <div className="col-span-2">
              <p className="text-sm text-gray-600">Memory Usage</p>
              <div className="w-full bg-gray-200 rounded-full h-2.5 mt-2">
                <div
                  className="bg-amber-600 h-2.5 rounded-full"
                  style={{
                    width: `${((diagnostics?.memory?.total - diagnostics?.memory?.free) / diagnostics?.memory?.total * 100).toFixed(1)}%`
                  }}
                ></div>
              </div>
              <p className="text-sm text-gray-600 mt-1">
                {((diagnostics?.memory?.total - diagnostics?.memory?.free) / diagnostics?.memory?.total * 100).toFixed(1)}% used
              </p>
            </div>
          </div>
        </div>

        {/* Export Instructions */}
        <div className="bg-blue-50 rounded-lg p-6">
          <h3 className="font-semibold text-gray-800 mb-3">Export Support Package</h3>
          <p className="text-sm text-gray-600 mb-3">
            Click the Export button to download a diagnostics file. Include this file when contacting support for faster troubleshooting.
          </p>
          <p className="text-xs text-gray-500">
            The exported file contains system information, database status, and application version.
          </p>
        </div>
      </div>
    </div>
  );
}
