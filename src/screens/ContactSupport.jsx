import React, { useState, useEffect } from 'react';
import { Phone, Mail, MessageCircle, Clock, Building, ArrowLeft } from 'lucide-react';

export default function ContactSupport() {
  const [supportInfo, setSupportInfo] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fetchSupportInfo = async () => {
      try {
        const info = await window.api.help.getSupportInfo();
        setSupportInfo(info);
      } catch (error) {
        console.error('Failed to fetch support info:', error);
      } finally {
        setLoading(false);
      }
    };
    fetchSupportInfo();
  }, []);

  const handleCall = () => {
    window.open(`tel:${supportInfo?.phone}`);
  };

  const handleWhatsApp = () => {
    window.open(`https://wa.me/${supportInfo?.whatsapp}`);
  };

  const handleEmail = () => {
    window.open(`mailto:${supportInfo?.email}`);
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
      <div className="max-w-2xl mx-auto">
        {/* Header */}
        <div className="flex items-center gap-4 mb-8">
          <button
            onClick={() => window.history.back()}
            className="p-2 hover:bg-gray-100 rounded-full transition-colors"
          >
            <ArrowLeft className="w-6 h-6 text-gray-600" />
          </button>
          <div>
            <h1 className="text-3xl font-bold text-gray-800">Contact Support</h1>
            <p className="text-gray-600 mt-1">Get help with HotelBarDost POS</p>
          </div>
        </div>

        {/* Company Info */}
        <div className="bg-white rounded-lg shadow-md p-6 mb-6">
          <div className="flex items-center gap-3 mb-4">
            <Building className="w-6 h-6 text-amber-600" />
            <h2 className="text-xl font-bold text-gray-800">{supportInfo?.company}</h2>
          </div>
          <p className="text-gray-600">
            Professional bar and restaurant management system
          </p>
        </div>

        {/* Contact Methods */}
        <div className="grid gap-4 mb-6">
          {/* Phone */}
          <div className="bg-white rounded-lg shadow-md p-6">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-4">
                <div className="p-3 bg-blue-100 rounded-full">
                  <Phone className="w-6 h-6 text-blue-600" />
                </div>
                <div>
                  <h3 className="font-semibold text-gray-800">Phone Support</h3>
                  <p className="text-2xl font-bold text-gray-900">{supportInfo?.phone}</p>
                  <p className="text-sm text-gray-600">{supportInfo?.contact}</p>
                </div>
              </div>
              <button
                onClick={handleCall}
                className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors"
              >
                Call
              </button>
            </div>
          </div>

          {/* WhatsApp */}
          <div className="bg-white rounded-lg shadow-md p-6">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-4">
                <div className="p-3 bg-green-100 rounded-full">
                  <MessageCircle className="w-6 h-6 text-green-600" />
                </div>
                <div>
                  <h3 className="font-semibold text-gray-800">WhatsApp Support</h3>
                  <p className="text-2xl font-bold text-gray-900">{supportInfo?.whatsapp}</p>
                  <p className="text-sm text-gray-600">Quick response via chat</p>
                </div>
              </div>
              <button
                onClick={handleWhatsApp}
                className="px-4 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700 transition-colors"
              >
                Chat
              </button>
            </div>
          </div>

          {/* Email */}
          <div className="bg-white rounded-lg shadow-md p-6">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-4">
                <div className="p-3 bg-purple-100 rounded-full">
                  <Mail className="w-6 h-6 text-purple-600" />
                </div>
                <div>
                  <h3 className="font-semibold text-gray-800">Email Support</h3>
                  <p className="text-lg font-bold text-gray-900">{supportInfo?.email}</p>
                  <p className="text-sm text-gray-600">For detailed inquiries</p>
                </div>
              </div>
              <button
                onClick={handleEmail}
                className="px-4 py-2 bg-purple-600 text-white rounded-lg hover:bg-purple-700 transition-colors"
              >
                Email
              </button>
            </div>
          </div>
        </div>

        {/* Support Hours */}
        <div className="bg-amber-50 rounded-lg p-6 mb-6">
          <div className="flex items-center gap-3 mb-3">
            <Clock className="w-6 h-6 text-amber-600" />
            <h3 className="text-lg font-semibold text-gray-800">Support Hours</h3>
          </div>
          <p className="text-2xl font-bold text-gray-900">{supportInfo?.hours}</p>
          <p className="text-sm text-gray-600 mt-1">
            We are available during these hours for phone and WhatsApp support.
            Email support is available 24/7.
          </p>
        </div>

        {/* Tips */}
        <div className="bg-gray-50 rounded-lg p-6">
          <h3 className="font-semibold text-gray-800 mb-3">Before Contacting Support</h3>
          <ul className="space-y-2 text-sm text-gray-600">
            <li className="flex items-start gap-2">
              <span className="text-amber-600">•</span>
              Check the User Guide for common questions
            </li>
            <li className="flex items-start gap-2">
              <span className="text-amber-600">•</span>
              Check the Troubleshooting section in the User Guide
            </li>
            <li className="flex items-start gap-2">
              <span className="text-amber-600">•</span>
              Have your error messages or screenshots ready
            </li>
            <li className="flex items-start gap-2">
              <span className="text-amber-600">•</span>
              Be available for troubleshooting if calling
            </li>
          </ul>
        </div>
      </div>
    </div>
  );
}
