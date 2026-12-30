type HeadingProps = { id: string; title: string; lead?: string };

export const SectionHeading = ({ id, title, lead }: HeadingProps) => (
  <div className="max-w-[760px]">
    <h2 id={id} className="section-title">
      {title}
    </h2>
    {lead ? <p className="mt-3.5 max-w-[640px] text-[16px] leading-relaxed text-muted-foreground">{lead}</p> : null}
  </div>
);
