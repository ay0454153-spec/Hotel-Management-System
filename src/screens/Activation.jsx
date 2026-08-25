import React, { useState, useEffect } from 'react'
import { Shield, Copy, CheckCircle, AlertCircle, Clock } from 'lucide-react'

export function Activation({ onActivated }) {
  const [status, setStatus] = useState(null)
  const [machineId, setMachineId] = useState('')
  const [key, setKey] = useState('')
  const [loading, setLoading] = useState(false)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    window.api.license.getStatus().then(s => {
      setStatus(s)
      setMachineId(s.machineId)
    })
  }, [])

  const handleCopy = () => {
    navigator.clipboard.writeText(machineId)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  const handleActivate = async () => {
    if (!key.trim()) return
    setLoading(true)
    setError('')
    const result = await window.api.license.activate(key.trim())
    if (result.success) {
      onActivated()
    } else {
      setError(result.error)
      setLoading(false)
    }
  }

  const handleContinueTrial = () => {
    onActivated()
  }

  if (!status) {
    return (
      <div style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        height: '100vh',
        background: '#f9fafb',
      }}>
        <div style={{
          color: '#6b7280',
          fontSize: '14px',
        }}>
          Checking license...
        </div>
      </div>
    )
  }

  const isExpired = status.status === 'expired'
  const isTrial = status.status === 'trial'

  return (
    <div style={{
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      height: '100vh',
      background: '#f9fafb',
      fontFamily:
        '-apple-system, BlinkMacSystemFont, sans-serif',
    }}>
      <div style={{
        width: '460px',
        background: '#fff',
        borderRadius: '16px',
        boxShadow: '0 20px 60px rgba(0,0,0,0.12)',
        padding: '40px',
      }}>

        {/* Header */}
        <div style={{
          display: 'flex',
          alignItems: 'center',
          gap: '14px',
          marginBottom: '28px',
        }}>
          <div style={{
            width: '52px',
            height: '52px',
            borderRadius: '14px',
            background: isExpired
              ? '#fee2e2' : '#fef3c7',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}>
            {isExpired
              ? <AlertCircle size={26}
                  color="#dc2626" />
              : <Shield size={26}
                  color="#d97706" />
            }
          </div>
          <div>
            <div style={{
              fontSize: '20px',
              fontWeight: '800',
              color: '#111827',
            }}>
              HotelBarDost POS
            </div>
            <div style={{
              fontSize: '13px',
              color: '#6b7280',
              marginTop: '2px',
            }}>
              {isExpired
                ? 'Trial expired — activation required'
                : `Trial active — ${status.daysRemaining} day${status.daysRemaining !== 1 ? 's' : ''} remaining` 
              }
            </div>
          </div>
        </div>

        {/* Trial banner */}
        {isTrial && (
          <div style={{
            background: '#f0fdf4',
            border: '1.5px solid #bbf7d0',
            borderRadius: '10px',
            padding: '12px 14px',
            marginBottom: '20px',
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
          }}>
            <Clock size={16} color="#16a34a" />
            <div style={{
              fontSize: '13px',
              color: '#15803d',
              lineHeight: '1.5',
            }}>
              <strong>
                {status.daysRemaining} day
                {status.daysRemaining !== 1
                  ? 's' : ''} remaining
              </strong>
              {' '}in your free trial.
              Activate now to avoid interruption.
            </div>
          </div>
        )}

        {/* Expired banner */}
        {isExpired && (
          <div style={{
            background: '#fef2f2',
            border: '1.5px solid #fecaca',
            borderRadius: '10px',
            padding: '14px',
            marginBottom: '20px',
          }}>
            <div style={{
              fontSize: '13px',
              fontWeight: '700',
              color: '#dc2626',
              marginBottom: '4px',
            }}>
              Your 2-day trial has ended.
            </div>
            <div style={{
              fontSize: '12px',
              color: '#991b1b',
              lineHeight: '1.5',
            }}>
              Contact HotelBarDost on WhatsApp to get
              your activation key and continue
              using HotelBarDost POS.
            </div>
          </div>
        )}

        {/* Machine ID */}
        <div style={{ marginBottom: '20px' }}>
          <label style={{
            display: 'block',
            fontSize: '11px',
            fontWeight: '700',
            color: '#374151',
            marginBottom: '7px',
            textTransform: 'uppercase',
            letterSpacing: '0.06em',
          }}>
            Your Machine ID
          </label>
          <div style={{
            display: 'flex',
            gap: '8px',
          }}>
            <div style={{
              flex: 1,
              padding: '11px 14px',
              background: '#f9fafb',
              border: '1.5px solid #e5e7eb',
              borderRadius: '9px',
              fontFamily: 'monospace',
              fontSize: '16px',
              fontWeight: '700',
              color: '#111827',
              letterSpacing: '0.12em',
            }}>
              {machineId || '...'}
            </div>
            <button
              onClick={handleCopy}
              style={{
                padding: '11px 14px',
                borderRadius: '9px',
                border: '1.5px solid',
                borderColor: copied
                  ? '#bbf7d0' : '#e5e7eb',
                background: copied
                  ? '#f0fdf4' : '#f9fafb',
                color: copied
                  ? '#16a34a' : '#374151',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '5px',
                fontSize: '12px',
                fontWeight: '600',
                whiteSpace: 'nowrap',
              }}
            >
              {copied
                ? <><CheckCircle size={13}/>
                    Copied</>
                : <><Copy size={13}/> Copy</>
              }
            </button>
          </div>
          <div style={{
            fontSize: '11px',
            color: '#9ca3af',
            marginTop: '5px',
          }}>
            Send this to HotelBarDost via WhatsApp
            to get your activation key
          </div>
        </div>

        {/* Key input */}
        <div style={{ marginBottom: '20px' }}>
          <label style={{
            display: 'block',
            fontSize: '11px',
            fontWeight: '700',
            color: '#374151',
            marginBottom: '7px',
            textTransform: 'uppercase',
            letterSpacing: '0.06em',
          }}>
            Activation Key
          </label>
          <input
            type="text"
            placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
            value={key}
            onChange={e => {
              setKey(e.target.value)
              setError('')
            }}
            onKeyDown={e => {
              if (e.key === 'Enter') handleActivate()
            }}
            style={{
              width: '100%',
              padding: '11px 14px',
              border: `1.5px solid ${
                error ? '#fca5a5' : '#e5e7eb'
              }`,
              borderRadius: '9px',
              fontSize: '13px',
              fontFamily: 'monospace',
              outline: 'none',
              boxSizing: 'border-box',
              background: error ? '#fff5f5' : '#fff',
            }}
          />
          {error && (
            <div style={{
              display: 'flex',
              alignItems: 'center',
              gap: '5px',
              fontSize: '12px',
              color: '#dc2626',
              marginTop: '5px',
            }}>
              <AlertCircle size={13} />
              {error}
            </div>
          )}
        </div>

        {/* Buttons */}
        <div style={{
          display: 'flex',
          gap: '10px',
        }}>
          {isTrial && (
            <button
              onClick={handleContinueTrial}
              style={{
                flex: 1,
                padding: '12px',
                borderRadius: '10px',
                border: '1.5px solid #e5e7eb',
                background: '#f9fafb',
                color: '#374151',
                fontSize: '13px',
                fontWeight: '600',
                cursor: 'pointer',
              }}
            >
              Continue Trial
              ({status.daysRemaining}d left)
            </button>
          )}
          <button
            onClick={handleActivate}
            disabled={loading || !key.trim()}
            style={{
              flex: 2,
              padding: '12px',
              borderRadius: '10px',
              border: 'none',
              background: key.trim()
                ? '#f59e0b' : '#e5e7eb',
              color: key.trim()
                ? '#000' : '#9ca3af',
              fontSize: '13px',
              fontWeight: '700',
              cursor: key.trim()
                ? 'pointer' : 'not-allowed',
            }}
          >
            {loading
              ? 'Activating...'
              : 'Activate Software'
            }
          </button>
        </div>

        {/* Footer */}
        <div style={{
          marginTop: '24px',
          paddingTop: '16px',
          borderTop: '1px solid #f3f4f6',
          fontSize: '11px',
          color: '#9ca3af',
          textAlign: 'center',
          lineHeight: '1.7',
        }}>
          HotelBarDost Bar & Restaurant Management System
          <br />
          Licensed Software · Unauthorized use prohibited
          <br />
          Contact HotelBarDost: 8421470722
        </div>
      </div>
    </div>
  )
}
