export default {
  content: [
    './index.html',
    './src/**/*.{js,jsx,ts,tsx}',
  ],
  safelist: [
    // Backgrounds
    'bg-white', 'bg-black',
    'bg-gray-50', 'bg-gray-100', 'bg-gray-200',
    'bg-amber-50', 'bg-amber-100', 'bg-amber-400', 'bg-amber-500', 'bg-amber-600',
    'bg-red-50', 'bg-red-100', 'bg-red-600', 'bg-red-700', 'bg-red-800',
    'bg-yellow-50', 'bg-yellow-100', 'bg-yellow-400', 'bg-yellow-500', 'bg-yellow-600',
    'bg-green-50', 'bg-green-100', 'bg-green-600', 'bg-green-700', 'bg-green-800',
    'bg-blue-50', 'bg-blue-100', 'bg-blue-600', 'bg-blue-700', 'bg-blue-800',
    'bg-purple-50', 'bg-purple-100', 'bg-purple-600', 'bg-purple-700',
    'bg-orange-50', 'bg-orange-100', 'bg-orange-500', 'bg-orange-600',
    'bg-emerald-50', 'bg-emerald-100', 'bg-emerald-600', 'bg-emerald-700',

    // Text colors
    'text-white', 'text-black',
    'text-gray-400', 'text-gray-500', 'text-gray-600', 'text-gray-700', 'text-gray-900',
    'text-amber-500', 'text-amber-600', 'text-amber-700',
    'text-red-500', 'text-red-600', 'text-red-700',
    'text-yellow-500', 'text-yellow-600', 'text-yellow-700',
    'text-green-600', 'text-green-700', 'text-green-800',
    'text-blue-600', 'text-blue-700', 'text-blue-800',
    'text-purple-600', 'text-purple-700',
    'text-emerald-600', 'text-emerald-700',
    'text-orange-600', 'text-orange-700',

    // Borders
    'border', 'border-2', 'border-4',
    'border-gray-200', 'border-gray-300', 'border-gray-400',
    'border-amber-200', 'border-amber-400', 'border-amber-500',
    'border-red-200', 'border-red-400', 'border-red-600',
    'border-yellow-200', 'border-yellow-400', 'border-yellow-500',
    'border-green-200', 'border-green-400', 'border-green-600',
    'border-blue-200', 'border-blue-400', 'border-blue-600',
    'border-purple-200', 'border-purple-400', 'border-purple-600',
    'border-emerald-200', 'border-emerald-400', 'border-emerald-600',
    'border-orange-200', 'border-orange-400', 'border-orange-600',
    'border-dashed', 'border-t-2', 'border-t-4',
    'border-t-amber-500', 'border-t-red-500', 'border-t-blue-500',
    'border-t-green-500', 'border-t-purple-500', 'border-t-orange-500',
    'border-t-emerald-500',
    'border-l-4',
    'border-l-amber-500', 'border-l-red-500', 'border-l-green-500',
    'border-l-orange-500', 'border-l-blue-500', 'border-l-gray-300',

    // Ring / shadow glow for selected table
    'ring-2', 'ring-4',
    'ring-amber-400', 'ring-red-400', 'ring-yellow-400',
    'ring-green-400', 'ring-blue-400',
    'ring-offset-2',

    // Opacity
    'opacity-50', 'opacity-60', 'opacity-40',

    // Sizing
    'w-2', 'w-3', 'w-4', 'w-5', 'w-6', 'w-8', 'w-9', 'w-10', 'w-12', 'w-14', 'w-16',
    'h-2', 'h-3', 'h-4', 'h-5', 'h-6', 'h-8', 'h-9', 'h-10', 'h-12', 'h-14', 'h-16',
    'w-full', 'h-full', 'h-screen', 'w-screen',
    'min-w-0', 'max-w-xs', 'max-w-sm', 'max-w-md', 'max-w-lg', 'max-w-xl', 'max-w-2xl', 'max-w-3xl',

    // Display
    'flex', 'flex-col', 'flex-1', 'flex-shrink-0', 'hidden', 'block', 'inline-flex', 'grid',

    // Rounded
    'rounded', 'rounded-md', 'rounded-lg', 'rounded-xl', 'rounded-2xl', 'rounded-full',

    // Font
    'font-medium', 'font-semibold', 'font-bold', 'font-extrabold',
    'text-xs', 'text-sm', 'text-base', 'text-lg', 'text-xl', 'text-2xl',

    // Animations
    'animate-spin', 'animate-pulse', 'animate-fadeIn',

    // Shadow
    'shadow-sm', 'shadow', 'shadow-md', 'shadow-lg',
    'shadow-amber-200',

    // Transitions
    'transition-all', 'transition-colors', 'transition-opacity',
    'duration-150', 'duration-200',

    // Overflow
    'overflow-hidden', 'overflow-y-auto', 'overflow-x-auto',

    // Position
    'relative', 'absolute', 'fixed', 'inset-0', 'z-50', 'z-40',

    // Cursor
    'cursor-pointer', 'cursor-not-allowed', 'cursor-col-resize',

    // Grid
    'grid-cols-1', 'grid-cols-2', 'grid-cols-3', 'grid-cols-4',
    'grid-cols-5', 'grid-cols-6',
    'col-span-1', 'col-span-2', 'col-span-3',
    'gap-1', 'gap-2', 'gap-3', 'gap-4', 'gap-5', 'gap-6',

    // Flex
    'items-center', 'items-start', 'items-end',
    'justify-center', 'justify-between', 'justify-end', 'justify-start',
    'gap-1', 'gap-2', 'gap-3', 'gap-4',

    // Padding / Margin
    'p-1', 'p-2', 'p-3', 'p-4', 'p-5', 'p-6',
    'px-2', 'px-3', 'px-4', 'px-5', 'px-6',
    'py-1', 'py-2', 'py-3', 'py-4', 'py-5',
    'pt-2', 'pt-3', 'pt-4', 'pb-2', 'pb-3', 'pb-4',
    'pl-2', 'pl-3', 'pl-4', 'pl-8', 'pl-10',
    'pr-2', 'pr-3', 'pr-4', 'pr-10',
    'mt-1', 'mt-2', 'mt-3', 'mt-4',
    'mb-1', 'mb-2', 'mb-3', 'mb-4',
    'ml-auto', 'mr-auto', 'mx-auto',

    // Line clamp
    'line-clamp-1', 'line-clamp-2',

    // Divide
    'divide-y', 'divide-gray-50', 'divide-gray-100',

    // Whitespace
    'whitespace-nowrap',

    // Select
    'select-none',
  ],
  theme: {
    extend: {
      colors: {
        amber: {
          50: '#fffbeb', 100: '#fef3c7', 200: '#fde68a',
          300: '#fcd34d', 400: '#fbbf24', 500: '#f59e0b',
          600: '#d97706', 700: '#b45309', 800: '#92400e', 900: '#78350f',
        },
      },
    },
  },
  plugins: [],
}
