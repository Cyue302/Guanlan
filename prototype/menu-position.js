// Fixed menus use visual viewport coordinates, including keyboard/zoom offsets.
export function positionAnchoredMenu(anchor,viewport,{width=220,height=420,alignEnd=false}={}){
  const margin=8,gap=5;
  const left=viewport.left+margin,right=viewport.left+viewport.width-margin;
  const top=viewport.top+margin,bottom=viewport.top+viewport.height-margin;
  width=Math.max(0,Math.min(width,right-left));
  const below=Math.max(0,bottom-anchor.bottom-gap),above=Math.max(0,anchor.top-gap-top);
  const down=below>=height||below>=above;
  height=Math.max(0,Math.min(height,down?below:above));
  return {width,height,left:Math.max(left,Math.min(alignEnd?anchor.right-width:anchor.left,right-width)),top:Math.max(top,Math.min(down?anchor.bottom+gap:anchor.top-gap-height,bottom-height))};
}
