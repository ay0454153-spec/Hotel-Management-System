import React from 'react'
import { Button } from './shared/Button'

export function EmptyState({ icon: Icon, title, description, action, actionLabel, actionIcon: ActionIcon }) {
  return (
    <div className="flex flex-col items-center justify-center py-16 px-8 text-center">
      {Icon && (
        <div className="w-16 h-16 bg-gray-100 rounded-2xl flex items-center justify-center mb-4">
          <Icon className="w-8 h-8 text-gray-400" />
        </div>
      )}
      <h3 className="text-base font-bold text-gray-900 mb-1">{title}</h3>
      {description && <p className="text-sm text-gray-500 max-w-xs mb-6">{description}</p>}
      {action && actionLabel && (
        <Button onClick={action} icon={ActionIcon} size="sm">
          {actionLabel}
        </Button>
      )}
    </div>
  )
}
