import React, { useState, useEffect } from 'react';
import { BookOpen, FileText, ArrowLeft, ExternalLink } from 'lucide-react';

export default function Documentation() {
  const [selectedGuide, setSelectedGuide] = useState('quick-start');
  const [content, setContent] = useState('');

  const guides = [
    { id: 'quick-start', title: 'Quick Start Guide', icon: BookOpen, file: 'QUICK_START_GUIDE.md' },
    { id: 'installation', title: 'Installation Guide', icon: FileText, file: 'INSTALLATION_GUIDE.md' },
    { id: 'user', title: 'User Guide', icon: BookOpen, file: 'USER_GUIDE.md' },
    { id: 'admin', title: 'Administrator Guide', icon: FileText, file: 'ADMINISTRATOR_GUIDE.md' },
    { id: 'backup', title: 'Backup Guide', icon: FileText, file: 'BACKUP_GUIDE.md' },
  ];

  const loadGuide = async (guideId) => {
    try {
      const guide = guides.find(g => g.id === guideId);
      const response = await fetch(`./docs/${guide.file}`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const text = await response.text();
      setContent(text);
    } catch (error) {
      console.error('Failed to load guide:', error);
      setContent('Failed to load documentation. Please check that the docs folder is included in the build.');
    }
  };

  useEffect(() => {
    loadGuide(selectedGuide);
  }, [selectedGuide]);

  const formatMarkdown = (text) => {
    if (!text) return '';
    
    // Simple markdown formatting
    let html = text
      // Headers
      .replace(/^### (.*$)/gim, '<h3 class="text-lg font-bold text-gray-800 mt-6 mb-3">$1</h3>')
      .replace(/^## (.*$)/gim, '<h2 class="text-xl font-bold text-gray-800 mt-8 mb-4">$1</h2>')
      .replace(/^# (.*$)/gim, '<h1 class="text-2xl font-bold text-gray-900 mt-6 mb-4">$1</h1>')
      // Bold
      .replace(/\*\*(.*?)\*\*/g, '<strong class="font-semibold">$1</strong>')
      // Lists
      .replace(/^- (.*$)/gim, '<li class="ml-4 mb-1 text-gray-700">$1</li>')
      .replace(/^(\d+)\. (.*$)/gim, '<li class="ml-4 mb-1 text-gray-700">$2</li>')
      // Code blocks
      .replace(/```([\s\S]*?)```/g, '<pre class="bg-gray-100 p-4 rounded-lg my-4 overflow-x-auto"><code class="text-sm">$1</code></pre>')
      // Inline code
      .replace(/`([^`]+)`/g, '<code class="bg-gray-100 px-1 py-0.5 rounded text-sm">$1</code>')
      // Line breaks
      .replace(/\n\n/g, '</p><p class="mb-4 text-gray-700">')
      .replace(/\n/g, '<br>');
    
    return `<p class="mb-4 text-gray-700">${html}</p>`;
  };

  return (
    <div className="p-8">
      <div className="max-w-6xl mx-auto">
        {/* Header */}
        <div className="flex items-center gap-4 mb-8">
          <button
            onClick={() => window.history.back()}
            className="p-2 hover:bg-gray-100 rounded-full transition-colors"
          >
            <ArrowLeft className="w-6 h-6 text-gray-600" />
          </button>
          <div>
            <h1 className="text-3xl font-bold text-gray-800">Documentation</h1>
            <p className="text-gray-600 mt-1">User guides and documentation for HotelBarDost POS</p>
          </div>
        </div>

        <div className="flex gap-6">
          {/* Sidebar */}
          <div className="w-64 flex-shrink-0 overflow-y-auto hidden md:block" style={{ maxHeight: 'calc(100dvh - 120px)' }}>
            <div className="bg-white rounded-lg shadow-md p-4">
              <h2 className="text-sm font-bold text-gray-500 uppercase tracking-widest mb-4">Guides</h2>
              <div className="space-y-2">
                {guides.map((guide) => (
                  <button
                    key={guide.id}
                    onClick={() => setSelectedGuide(guide.id)}
                    className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-left transition-colors ${
                      selectedGuide === guide.id
                        ? 'bg-amber-50 text-amber-700 border border-amber-200'
                        : 'text-gray-600 hover:bg-gray-50 border border-transparent'
                    }`}
                  >
                    <guide.icon className={`w-4 h-4 flex-shrink-0 ${selectedGuide === guide.id ? 'text-amber-600' : 'text-gray-400'}`} />
                    <span className="text-sm font-medium">{guide.title}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Support Card */}
            <div className="bg-blue-50 rounded-lg p-4 mt-4">
              <h3 className="font-semibold text-gray-800 mb-2">Need Help?</h3>
              <p className="text-sm text-gray-600 mb-3">Contact support for assistance</p>
              <div className="text-sm">
                <p className="font-medium text-gray-800">8421470722</p>
                <p className="text-gray-600">HotelBarDost</p>
                <p className="text-gray-600">9 AM - 10 PM</p>
              </div>
            </div>
          </div>

          {/* Content */}
          <div className="flex-1 bg-white rounded-lg shadow-md p-4 sm:p-8 overflow-y-auto" style={{ maxHeight: 'calc(100dvh - 120px)' }}>
            <div className="prose max-w-none">
              <div dangerouslySetInnerHTML={{ __html: formatMarkdown(content) }} />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
