import React, { useState } from 'react'
import { PluginStatus } from '../../types/plugins'
import { pluginIcon } from './meta'
import { withBase } from '../../utils/base'

interface PluginIconProps {
  plugin: Pick<PluginStatus, 'iconUrl' | 'manifest'> & { fallbackIconUrl?: string }
  /** Size and corners of the tile */
  className: string
  /** Fill and color of the tile behind a lucide icon; an image gets a quiet fill instead */
  fill: string
  /** Of the lucide icon */
  size: number
  /** Not running: the image goes grey, as the lucide icon's fill does */
  muted?: boolean
}

/** A plugin's icon in its tile: the image its package names in `llbot.icon`, else the lucide icon it names. */
const PluginIcon: React.FC<PluginIconProps> = ({ plugin, className, fill, size, muted }) => {
  // Broken URLs fall through primary -> secondary (e.g. jsDelivr npm -> jsDelivr GitHub) -> lucide icon
  const [broken, setBroken] = useState<string[]>([])
  const candidate = [plugin.iconUrl, plugin.fallbackIconUrl]
    .find((url): url is string => !!url && !broken.includes(url))
  const image = candidate ? withBase(candidate) : undefined
  if (image) {
    return (
      <div className={`flex-shrink-0 overflow-hidden fill-quiet ${className}`}>
        <img
          src={image}
          alt=""
          draggable={false}
          onError={() => candidate && setBroken(prev => prev.includes(candidate) ? prev : [...prev, candidate])}
          className={`w-full h-full object-cover transition-[filter,opacity] ${muted ? 'grayscale opacity-60' : ''}`}
        />
      </div>
    )
  }
  const Icon = pluginIcon(plugin)
  return (
    <div className={`flex items-center justify-center flex-shrink-0 ${fill} ${className}`}>
      <Icon size={size} />
    </div>
  )
}

export default PluginIcon
